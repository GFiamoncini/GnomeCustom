// SPDX-FileCopyrightText: 2026 Gabriel Fiamoncini
// SPDX-License-Identifier: GPL-3.0-or-later

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {setDeviceName} from '../../lib/bluetooth.js';
import {readDevices} from '../../services/bluetooth/devices.js';
import {spinRow, enumRow, switchRow, infoRow, escapeMarkup} from '../widgets.js';

export class BluetoothPage extends Adw.PreferencesPage {
    static {
        GObject.registerClass(this);
    }

    /**
     * @param {object} settings Gio.Settings de `…gnomecustom.bluetooth`
     * @param {Function} _ função de tradução
     * @param {object} [options]
     * @param {Function} [options.devices] (cancellable) => Promise<dispositivos>;
     *     os testes injetam uma lista falsa, e o padrão pergunta ao BlueZ
     */
    constructor(settings, _, {devices = null} = {}) {
        super({
            title: _('Bluetooth'),
            icon_name: 'bluetooth-active-symbolic',
            // O `preferences-target` acha a página por aqui.
            name: 'bluetooth',
        });

        this._settings = settings;
        this._ = _;

        const panel = new Adw.PreferencesGroup({
            title: _('Top bar'),
            description: _('Each connected device appears with its battery. The card lists paired devices and turns the radio on or off; clicking a device connects or disconnects it, and the ✕ hides it from the card.'),
        });
        panel.add(enumRow({
            title: _('Position'),
            settings,
            key: 'panel-position',
            options: [
                ['left', _('Left')],
                ['center', _('Centre')],
                ['right', _('Right')],
            ],
        }));
        panel.add(switchRow({
            title: _('Hide when nothing is connected'),
            subtitle: _('When off, the Bluetooth icon stays in the top bar'),
            settings,
            key: 'hide-when-disconnected',
        }));
        this.add(panel);

        const battery = new Adw.PreferencesGroup({title: _('Battery')});
        battery.add(switchRow({
            title: _('Battery percentage in the top bar'),
            subtitle: _('When off, only the icon of each device is shown; the card keeps the percentage'),
            settings,
            key: 'show-battery',
        }));
        battery.add(spinRow({
            title: _('Low battery at or below'),
            subtitle: _('In percent; the device turns red. 0 turns the warning off'),
            settings,
            key: 'low-battery-threshold',
            min: 0,
            max: 100,
            step: 5,
        }));
        this.add(battery);

        this._addNamesGroup(devices ?? (cancellable => readDevices(cancellable)));
    }

    /**
     * Apelidos que só o card mostra, como no WinDock (2026-11-23): o nome do
     * sistema no título do campo e o apelido no texto. Todos os pareados, também
     * os escondidos. A lista vem do BlueZ, numa leitura só, ao abrir a janela.
     */
    _addNamesGroup(loadDevices) {
        const _ = this._;
        this._namesGroup = new Adw.PreferencesGroup({
            title: _('Device names'),
            description: _('A name that only GnomeCustom shows, in the Bluetooth card. The system keeps its own name; clearing the field goes back to it. The pencil next to a device in the card opens this list.'),
        });
        this.add(this._namesGroup);
        this._nameRows = new Map();   // endereço -> Adw.EntryRow
        this._pendingFocus = null;

        const cancellable = new Gio.Cancellable();
        this.connect('destroy', () => cancellable.cancel());
        /** Para os testes: resolve quando a lista estiver montada. */
        this.namesLoaded = loadDevices(cancellable)
            .then(devices => this._fillNames(devices))
            .catch(e => {
                if (e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
                console.warn(`[GnomeCustom] Bluetooth: não deu para listar os dispositivos: ${e.message}`);
                this._namesGroup.add(infoRow({
                    title: _('Bluetooth is not available'),
                    subtitle: _('The list appears when the Bluetooth service is running.'),
                }));
            });
    }

    _fillNames(devices) {
        const _ = this._;
        const paired = devices.filter(device => device.paired)
            .sort((a, b) => a.name.localeCompare(b.name));
        if (paired.length === 0) {
            this._namesGroup.add(infoRow({
                title: _('No paired devices'),
                subtitle: _('Pair a device in the Bluetooth settings, then reopen this window.'),
            }));
            return;
        }

        const names = this._settings.get_value('device-names').deepUnpack();
        for (const device of paired) {
            const row = new Adw.EntryRow({
                title: escapeMarkup(device.name),
                text: names[device.address] ?? '',
            });
            row.add_prefix(new Gtk.Image({icon_name: device.icon}));
            // Grava a cada tecla, como no WinDock; vazio volta ao nome do sistema.
            row.connect('changed', () => this._saveName(device.address, row.text));
            this._namesGroup.add(row);
            this._nameRows.set(device.address, row);
        }

        if (this._pendingFocus)
            this.focusItem(this._pendingFocus);
    }

    _saveName(address, text) {
        const names = this._settings.get_value('device-names').deepUnpack();
        const next = setDeviceName(names, address, text);
        // Um espaço no fim não muda o que se grava.
        if (JSON.stringify(next) === JSON.stringify(names))
            return;
        this._settings.set_value('device-names', new GLib.Variant('a{ss}', next));
    }

    /**
     * O campo de um dispositivo em foco: é para onde o lápis do card leva. A lista
     * chega depois da página (é uma chamada ao BlueZ), então o pedido espera por
     * ela; e o foco só pega com o campo na tela.
     *
     * @param {string} address
     */
    focusItem(address) {
        const row = this._nameRows.get(address);
        if (!row) {
            this._pendingFocus = address;
            return;
        }
        this._pendingFocus = null;
        if (row.get_mapped()) {
            this._focusRow(row);
            return;
        }
        const id = row.connect('map', () => {
            row.disconnect(id);
            this._focusRow(row);
        });
    }

    /**
     * Foco e rolagem até o campo. O `Gtk.Viewport` rola sozinho até quem ganha o
     * foco, mas não quando o foco chega antes do primeiro layout (janela abrindo):
     * o campo ainda não tem tamanho e ficava cortado no pé da janela. Então a
     * rolagem espera o campo ter altura.
     */
    _focusRow(row) {
        row.grab_focus();
        const viewport = row.get_ancestor(Gtk.Viewport.$gtype);
        if (!viewport)
            return;
        row.add_tick_callback(() => {
            if (row.get_height() === 0)
                return GLib.SOURCE_CONTINUE;
            viewport.scroll_to(row, null);
            return GLib.SOURCE_REMOVE;
        });
    }
}

// SPDX-FileCopyrightText: 2026 Gabriel Fiamoncini
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Regras sobre dispositivos Bluetooth, sem dependências.
 *
 * O estado espelha o ObjectManager do BlueZ: um mapa de caminho de objeto para as
 * interfaces que interessam (`Device1` e `Battery1`), com as propriedades já
 * desempacotadas. As funções que alteram o estado recebem os mesmos dados dos
 * sinais `InterfacesAdded`, `InterfacesRemoved` e `PropertiesChanged`, o que deixa
 * a lógica testável sem barramento.
 *
 * Reimplementação independente (LICENSE-AUDIT.md §4): nada vem do Bluetooth
 * Battery Indicator, que lê o UPower por um script externo.
 */

export const DEVICE_IFACE = 'org.bluez.Device1';
export const BATTERY_IFACE = 'org.bluez.Battery1';
export const ADAPTER_IFACE = 'org.bluez.Adapter1';

const TRACKED = [DEVICE_IFACE, BATTERY_IFACE, ADAPTER_IFACE];

/** Nomes que o BlueZ usa e cujo equivalente simbólico tem outro nome. */
const ICON_ALIASES = {'audio-card': 'audio-speakers'};

/**
 * @param {?string} icon valor de `Device1.Icon`, ex. 'audio-headset'
 * @returns {string} nome de ícone simbólico
 */
export function symbolicIcon(icon) {
    const name = typeof icon === 'string' ? icon.trim() : '';
    if (!name)
        return 'bluetooth-active-symbolic';
    return `${ICON_ALIASES[name] ?? name}-symbolic`;
}

/**
 * Aplica `InterfacesAdded` (ou uma entrada de `GetManagedObjects`).
 * Interfaces que não interessam são ignoradas.
 *
 * @param {Map<string, object>} state
 * @param {string} path
 * @param {object} interfaces nome da interface → propriedades
 * @returns {Map<string, object>} o mesmo estado
 */
export function addInterfaces(state, path, interfaces) {
    for (const [name, properties] of Object.entries(interfaces ?? {})) {
        if (!TRACKED.includes(name))
            continue;
        const entry = state.get(path) ?? {};
        entry[name] = {...properties};
        state.set(path, entry);
    }
    return state;
}

/**
 * Aplica `InterfacesRemoved`.
 *
 * @param {Map<string, object>} state
 * @param {string} path
 * @param {string[]} names
 * @returns {Map<string, object>} o mesmo estado
 */
export function removeInterfaces(state, path, names) {
    const entry = state.get(path);
    if (!entry)
        return state;

    for (const name of names)
        delete entry[name];
    if (!TRACKED.some(iface => entry[iface]))
        state.delete(path);
    return state;
}

/**
 * Aplica `PropertiesChanged`. Só atualiza interfaces já conhecidas: as
 * propriedades completas chegam pelo `InterfacesAdded`.
 *
 * @returns {boolean} algo mudou no estado
 */
export function changeProperties(state, path, iface, changed, invalidated = []) {
    const properties = state.get(path)?.[iface];
    if (!properties)
        return false;

    Object.assign(properties, changed);
    for (const key of invalidated)
        delete properties[key];
    return true;
}

/**
 * @param {string} path
 * @param {object} entry interfaces do objeto, com `Device1` presente
 * @returns {{path: string, address: string, name: string, icon: string,
 *     paired: boolean, connected: boolean, battery: ?number}}
 */
export function normalizeDevice(path, entry) {
    const device = entry[DEVICE_IFACE];
    const percentage = entry[BATTERY_IFACE]?.Percentage;

    return {
        path,
        address: String(device.Address ?? ''),
        name: device.Alias || device.Name || device.Address || path,
        icon: symbolicIcon(device.Icon),
        paired: Boolean(device.Paired || device.Bonded),
        connected: Boolean(device.Connected),
        battery: Number.isFinite(percentage)
            ? Math.min(100, Math.max(0, Math.round(percentage)))
            : null,
    };
}

/** @returns {object[]} todos os dispositivos do estado, normalizados */
export function devicesFromState(state) {
    return [...state]
        .filter(([, entry]) => entry[DEVICE_IFACE])
        .map(([path, entry]) => normalizeDevice(path, entry));
}

/**
 * Põe o apelido que o usuário deu (`device-names`) no lugar do nome do sistema,
 * como o WinDock (pedido de 2026-11-23: "X11mouse2" e "AULA-F99Pro 5.0" no card).
 * O apelido só existe aqui: o BlueZ continua com o nome dele, guardado em
 * `systemName`. A chave é o endereço, a mesma do `hidden-devices`, então
 * esconder e renomear andam juntos.
 *
 * @param {object[]} devices
 * @param {Object<string, string>} [names] endereço → apelido
 * @returns {object[]} cópias, com `name` (o que se mostra) e `systemName`
 */
export function applyNames(devices, names = {}) {
    return devices.map(device => {
        const nickname = String(names[device.address] ?? '').trim();
        return {...device, name: nickname || device.name, systemName: device.name};
    });
}

/**
 * Grava ou apaga o apelido de um endereço. Vazio, ou só espaços, volta ao nome
 * do sistema.
 *
 * @param {Object<string, string>} names endereço → apelido
 * @param {string} address
 * @param {?string} nickname
 * @returns {Object<string, string>} mapa novo
 */
export function setDeviceName(names, address, nickname) {
    const next = {...names};
    if (!address)
        return next;
    const text = String(nickname ?? '').trim();
    if (text)
        next[address] = text;
    else
        delete next[address];
    return next;
}

/**
 * Dispositivos do card, como no WinDock: todos os pareados, conectados primeiro
 * e depois por nome, menos os que o usuário escondeu pelo ✕. Com os apelidos já
 * aplicados, a ordem é a do nome que se lê.
 *
 * @param {object[]} devices
 * @param {string[]} [hidden] endereços escondidos
 * @returns {object[]}
 */
export function visibleDevices(devices, hidden = []) {
    return devices
        .filter(device => device.paired && !hidden.includes(device.address))
        .sort((a, b) =>
            Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
}

/**
 * Estado do rádio: o primeiro adaptador do BlueZ.
 *
 * @param {Map<string, object>} state
 * @returns {?{path: string, powered: boolean}} null sem adaptador
 */
export function adapterOf(state) {
    const paths = [...state.keys()].filter(path => state.get(path)[ADAPTER_IFACE]).sort();
    if (paths.length === 0)
        return null;
    return {path: paths[0], powered: Boolean(state.get(paths[0])[ADAPTER_IFACE].Powered)};
}

/**
 * Texto de estado de uma linha.
 *
 * @param {{connected: boolean}} device
 * @param {boolean} busy conexão em andamento
 * @returns {string} 'connecting' | 'disconnecting' | 'connected' | 'paired'
 */
export function deviceStatus(device, busy) {
    if (busy)
        return device.connected ? 'disconnecting' : 'connecting';
    return device.connected ? 'connected' : 'paired';
}

/**
 * Esconde ou mostra um endereço, sem repetir.
 *
 * @param {string[]} list
 * @param {string} address
 * @param {boolean} hide
 * @returns {string[]} lista nova
 */
export function toggleHidden(list, address, hide) {
    const without = list.filter(entry => entry !== address);
    return hide && address ? [...without, address] : without;
}

/**
 * @param {?number} battery
 * @param {number} threshold 0 desliga o aviso
 * @returns {boolean} a bateria está no limite ou abaixo dele
 */
export function isLowBattery(battery, threshold) {
    return battery !== null && threshold > 0 && battery <= threshold;
}

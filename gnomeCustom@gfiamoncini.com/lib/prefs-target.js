// SPDX-FileCopyrightText: 2026 Gabriel Fiamoncini
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Onde a janela de preferências abre.
 *
 * O serviço de extensões do GNOME abre as preferências sem dizer em que página,
 * e com a janela já aberta recusa abrir outra ("Already showing a prefs
 * dialog"). Por isso o destino passa pela chave `preferences-target` do esquema
 * base: a extensão grava antes de pedir a janela, e as preferências vão até lá
 * ao abrir, ou na hora se já estavam abertas, e esvaziam a chave.
 *
 * Formato: `página` ou `página:item`. O item pode ter dois-pontos (um endereço
 * Bluetooth), então só o primeiro separa.
 */

/**
 * @param {string} page nome da página (`Adw.PreferencesPage.name`)
 * @param {?string} [item] o que focar dentro dela
 * @returns {string}
 */
export function formatPrefsTarget(page, item = null) {
    return item ? `${page}:${item}` : page;
}

/**
 * @param {?string} value
 * @returns {?{page: string, item: ?string}} null quando não há destino
 */
export function parsePrefsTarget(value) {
    const text = String(value ?? '').trim();
    if (!text)
        return null;
    const colon = text.indexOf(':');
    if (colon < 0)
        return {page: text, item: null};
    const page = text.slice(0, colon);
    if (!page)
        return null;
    return {page, item: text.slice(colon + 1) || null};
}

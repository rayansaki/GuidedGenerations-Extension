// scripts/tools/quickSwap.js
// [Fork addition] Quick swap for Impersonate 3rd: up to 5 saved slots
// (connection profile + preset), picked from a small menu next to the
// Impersonate 3rd button.

import { extension_settings, extensionName, debugLog, updateSettingsUI, getProfileList, getProfileApiType, getPresetsForApiType } from '../persistentGuides/guideExports.js';

export const QUICK_SWAP_SLOT_COUNT = 5;
const MENU_ID = 'gg_quickswap_menu';

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/** Filled slots, in order. */
export function getQuickSwapSlots() {
    const settings = extension_settings[extensionName] || {};
    const slots = [];
    for (let i = 1; i <= QUICK_SWAP_SLOT_COUNT; i++) {
        const name = (settings[`quickSwapName${i}`] || '').trim();
        const profile = (settings[`profileQuickSwap${i}`] || '').trim();
        const preset = (settings[`presetQuickSwap${i}`] || '').trim();
        if (!profile && !preset) continue;
        const label = name || [profile || 'Current profile', preset].filter(Boolean).join(' + ');
        slots.push({ index: i, name, profile, preset, label });
    }
    return slots;
}

/** The slot matching the current Impersonate 3rd profile + preset, if any. */
export function getActiveQuickSwapSlot() {
    const settings = extension_settings[extensionName] || {};
    const profile = (settings.profileImpersonate3rd || '').trim();
    const preset = (settings.presetImpersonate3rd || '').trim();
    return getQuickSwapSlots().find(s => s.profile === profile && s.preset === preset) || null;
}

export function getQuickSwapTitle() {
    const active = getActiveQuickSwapSlot();
    return `Impersonate 3rd quick swap (current: ${active ? active.label : 'not one of your slots'})`;
}

/** Returns '' if the slot can be used, otherwise a short reason. */
async function checkSlot(slot) {
    const context = SillyTavern.getContext();
    let presetList;
    if (slot.profile) {
        const profiles = await getProfileList();
        if (!profiles.includes(slot.profile)) return `Connection profile "${slot.profile}" no longer exists.`;
        const apiType = await getProfileApiType(slot.profile);
        presetList = apiType ? await getPresetsForApiType(apiType) : null;
    } else {
        presetList = context.getPresetManager?.()?.getPresetList?.();
    }
    if (slot.preset) {
        const names = presetList?.preset_names;
        const exists = Array.isArray(names)
            ? names.includes(slot.preset)
            : !!names && Object.prototype.hasOwnProperty.call(names, slot.preset);
        if (!exists) return `Preset "${slot.preset}" no longer exists.`;
    }
    return '';
}

async function applySlot(slot) {
    const problem = await checkSlot(slot);
    if (problem) {
        toastr.warning(`${problem} Fix slot ${slot.index} in Guided Generations settings.`, 'Quick swap');
        return;
    }
    const settings = extension_settings[extensionName];
    settings.profileImpersonate3rd = slot.profile;
    settings.presetImpersonate3rd = slot.preset;
    settings.profileImpersonate3rdApiType = slot.profile ? (await getProfileApiType(slot.profile)) || '' : '';
    SillyTavern.getContext().saveSettingsDebounced();

    const button = document.getElementById('gg_quickswap_button');
    if (button) button.title = getQuickSwapTitle();
    toastr.success(`Impersonate: ${slot.label}`, '', { timeOut: 2000 });
    debugLog(`[${extensionName}] Quick swap: slot ${slot.index} (${slot.profile} / ${slot.preset})`);

    // Keep the Impersonate 3rd row in the settings panel in step.
    await updateSettingsUI();
}

function closeMenu() {
    document.getElementById(MENU_ID)?.remove();
    document.removeEventListener('click', onOutsideClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
}

function onOutsideClick(event) {
    const menu = document.getElementById(MENU_ID);
    const button = document.getElementById('gg_quickswap_button');
    if (menu?.contains(event.target) || button?.contains(event.target)) return;
    closeMenu();
}

function onKeyDown(event) {
    if (event.key === 'Escape') closeMenu();
}

/** Opens the slot menu above the button, or closes it if already open. */
export function toggleQuickSwapMenu(button) {
    if (document.getElementById(MENU_ID)) {
        closeMenu();
        return;
    }

    const slots = getQuickSwapSlots();
    const active = getActiveQuickSwapSlot();

    const menu = document.createElement('div');
    menu.id = MENU_ID;
    menu.className = 'gg-tools-menu gg-quickswap-menu shown';

    if (slots.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'list-group-item gg-quickswap-empty';
        empty.textContent = 'No slots yet. Add them in Guided Generations settings → Preset Usage.';
        menu.appendChild(empty);
    }

    for (const slot of slots) {
        const item = document.createElement('a');
        item.href = '#';
        item.className = 'list-group-item interactable';
        const isActive = active?.index === slot.index;
        item.innerHTML = `<i class="fa-solid ${isActive ? 'fa-check' : 'fa-minus gg-quickswap-blank'} fa-fw"></i> <span>${escapeHtml(slot.label)}</span>`;
        item.title = [slot.profile || 'Current profile', slot.preset || 'No preset'].join(' + ');
        item.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            closeMenu();
            await applySlot(slot);
        });
        menu.appendChild(item);

        // Mark slots whose profile or preset has gone missing.
        checkSlot(slot).then(problem => {
            if (!problem) return;
            item.classList.add('gg-quickswap-broken');
            item.title = problem;
            item.querySelector('span')?.insertAdjacentHTML('beforeend', ' <i class="fa-solid fa-triangle-exclamation"></i>');
        });
    }

    document.body.appendChild(menu);

    // Position above the button, kept inside the window.
    const rect = button.getBoundingClientRect();
    const width = menu.offsetWidth;
    const left = Math.max(4, Math.min(rect.left, window.innerWidth - width - 4));
    menu.style.left = `${left}px`;
    menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;

    document.addEventListener('click', onOutsideClick, true);
    document.addEventListener('keydown', onKeyDown, true);
}

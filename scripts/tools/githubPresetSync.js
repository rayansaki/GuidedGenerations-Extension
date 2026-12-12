// scripts/tools/githubPresetSync.js
// [Fork addition] Update a chat completion preset in SillyTavern from a JSON file
// in a GitHub repo (private repos need a token). The preset is fully replaced,
// not merged, and SillyTavern's active preset is left alone.

import { extension_settings, extensionName, debugLog, updateSettingsUI } from '../persistentGuides/guideExports.js';

const FIELDS = {
    gg_githubToken: 'githubToken',
    gg_githubRepo: 'githubRepo',
    gg_githubPresetPath: 'githubPresetPath',
};

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function setStatus(container, text, color = '') {
    const status = container?.querySelector('#gg_githubStatus');
    if (status) {
        status.textContent = text;
        status.style.color = color;
    }
}

/**
 * Wires the GitHub fields and button in the settings panel.
 * @param {HTMLElement} container The extension's settings container
 */
export function setupGithubPresetSync(container) {
    const settings = extension_settings[extensionName];
    if (!settings || !container) return;

    for (const [id, key] of Object.entries(FIELDS)) {
        const input = container.querySelector(`#${id}`);
        if (!input) continue;
        input.value = settings[key] ?? '';
        input.addEventListener('change', () => {
            settings[key] = input.value.trim();
            SillyTavern.getContext().saveSettingsDebounced();
        });
    }

    const button = container.querySelector('#gg_githubUpdatePreset');
    if (button) {
        button.addEventListener('click', () => updatePresetFromGithub(container, button));
    }
}

/**
 * Downloads the preset file from GitHub and replaces the matching SillyTavern preset.
 * @param {HTMLElement} container The extension's settings container
 * @param {HTMLElement} [button] The button, disabled while working
 */
export async function updatePresetFromGithub(container, button) {
    const settings = extension_settings[extensionName] || {};
    const token = (settings.githubToken || '').trim();
    const repo = (settings.githubRepo || '').trim()
        .replace(/^https?:\/\/github\.com\//i, '')
        .replace(/\.git$/i, '')
        .replace(/\/+$/, '');
    const filePath = (settings.githubPresetPath || '').trim().replace(/^\/+/, '');

    if (!/^[^/\s]+\/[^/\s]+$/.test(repo) || !filePath) {
        setStatus(container, 'Fill in the repo (owner/name) and the file path first.', 'orange');
        return;
    }

    const presetName = filePath.split('/').pop().replace(/\.json$/i, '');
    const context = SillyTavern.getContext();

    const confirmed = await context.callGenericPopup(
        `Replace the preset <b>${escapeHtml(presetName)}</b> in SillyTavern with the version from GitHub?<br><br>` +
        'Any changes you made to it in SillyTavern and haven\'t pushed to GitHub will be lost.',
        context.POPUP_TYPE.CONFIRM,
    );
    if (!confirmed) return;

    if (button) button.disabled = true;
    setStatus(container, 'Downloading…');

    try {
        const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
        const url = `https://api.github.com/repos/${repo}/contents/${encodedPath}`;
        const headers = {
            Accept: 'application/vnd.github.raw+json',
            'X-GitHub-Api-Version': '2022-11-28',
        };
        if (token) headers.Authorization = `Bearer ${token}`;

        const response = await fetch(url, { headers, cache: 'no-store' });
        if (!response.ok) {
            const hints = {
                401: 'The token was rejected (wrong or expired).',
                403: 'GitHub refused the request (token permissions or rate limit).',
                404: 'File or repo not found, or the token can\'t see this repo.',
            };
            throw new Error(`GitHub answered ${response.status}. ${hints[response.status] || ''}`.trim());
        }

        let preset;
        try {
            preset = JSON.parse(await response.text());
        } catch {
            throw new Error('The file is not valid JSON.');
        }
        if (!preset || typeof preset !== 'object' || (!Array.isArray(preset.prompts) && !Array.isArray(preset.prompt_order))) {
            throw new Error('This file doesn\'t look like a chat completion preset.');
        }

        const presetManager = context.getPresetManager('openai');
        if (!presetManager) throw new Error('SillyTavern\'s chat completion preset manager is not available.');

        // Save on the server. skipUpdate stops SillyTavern from switching your
        // active preset to this one.
        await presetManager.savePreset(presetName, preset, { skipUpdate: true });

        // Replace the copy in the browser outright, so no old fields survive
        // (SillyTavern's own overwrite import merges them).
        const { presets, preset_names } = presetManager.getPresetList();
        let isNew = false;
        if (Object.prototype.hasOwnProperty.call(preset_names, presetName)) {
            presets[preset_names[presetName]] = preset;
        } else {
            isNew = true;
            presets.push(preset);
            const index = presets.length - 1;
            preset_names[presetName] = index;
            const select = document.getElementById('settings_preset_openai');
            if (select) {
                const option = document.createElement('option');
                option.value = String(index);
                option.textContent = presetName;
                select.appendChild(option);
            }
        }

        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setStatus(container, `✓ Updated "${presetName}" at ${time}${isNew ? ' (new preset)' : ''}.`, 'green');
        toastr.success(`"${presetName}" updated from GitHub.`, 'Guided Generations');
        debugLog(`[${extensionName}] Preset "${presetName}" replaced from ${repo}/${filePath}`);

        if (presetManager.getSelectedPresetName?.() === presetName) {
            toastr.info(`"${presetName}" is also your active preset. Reload the page to see the new version in the main settings.`, 'Guided Generations');
        }

        if (isNew) await updateSettingsUI();
    } catch (error) {
        console.error(`[${extensionName}] GitHub preset update failed:`, error);
        setStatus(container, `✗ ${error.message}`, 'red');
        toastr.error(error.message, 'Preset update failed');
    } finally {
        if (button) button.disabled = false;
    }
}

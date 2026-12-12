// scripts/tools/githubPresetSync.js
// [Fork addition] Update chat completion presets in SillyTavern from JSON files
// in a GitHub repo (private repos need a token).
// - Only presets whose saved copy differs from GitHub are replaced.
// - The browser copy is replaced outright, not merged.
// - Other presets are replaced quietly; if the active preset changed, it is
//   selected again so the new version is actually in use.

import { extension_settings, extensionName, debugLog, updateSettingsUI } from '../persistentGuides/guideExports.js';

const FIELDS = {
    gg_githubToken: 'githubToken',
    gg_githubRepo: 'githubRepo',
    gg_githubPresetPaths: 'githubPresetPaths',
};

let busy = false;

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/** Same data regardless of key order. */
function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function getPaths() {
    const raw = extension_settings[extensionName]?.githubPresetPaths || '';
    return [...new Set(raw.split('\n').map(p => p.trim().replace(/^\/+/, '')).filter(Boolean))];
}

function presetNameFromPath(filePath) {
    return filePath.split('/').pop().replace(/\.json$/i, '');
}

function setStatus(container, lines, color = '') {
    const status = container?.querySelector('#gg_githubStatus');
    if (!status) return;
    status.textContent = '';
    status.style.color = color;
    for (const line of [].concat(lines)) {
        const div = document.createElement('div');
        div.textContent = line;
        status.appendChild(div);
    }
}

function setButtonsDisabled(container, disabled) {
    container?.querySelectorAll('#gg_githubPresetButtons button').forEach(b => { b.disabled = disabled; });
}

function renderButtons(container) {
    const holder = container?.querySelector('#gg_githubPresetButtons');
    if (!holder) return;
    holder.textContent = '';
    const paths = getPaths();

    if (paths.length === 0) {
        const note = document.createElement('small');
        note.textContent = 'No files set yet. Add them under GitHub settings below.';
        holder.appendChild(note);
        return;
    }

    if (paths.length > 1) {
        const all = document.createElement('button');
        all.type = 'button';
        all.className = 'menu_button';
        all.innerHTML = '<i class="fa-solid fa-rotate"></i> Update all';
        all.title = 'Update every preset listed under GitHub settings';
        all.addEventListener('click', () => updatePresetsFromGithub(container, paths));
        holder.appendChild(all);
    }

    for (const filePath of paths) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'menu_button';
        button.innerHTML = `${paths.length === 1 ? '<i class="fa-solid fa-rotate"></i> ' : ''}${escapeHtml(presetNameFromPath(filePath))}`;
        button.title = `Update "${presetNameFromPath(filePath)}" from ${filePath}`;
        button.addEventListener('click', () => updatePresetsFromGithub(container, [filePath]));
        holder.appendChild(button);
    }
}

/**
 * Wires the GitHub fields and buttons in the settings panel.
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
            settings[key] = key === 'githubPresetPaths' ? input.value : input.value.trim();
            SillyTavern.getContext().saveSettingsDebounced();
            if (key === 'githubPresetPaths') renderButtons(container);
        });
    }

    renderButtons(container);
}

async function downloadPreset(repo, token, filePath) {
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const headers = {
        Accept: 'application/vnd.github.raw+json',
        'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`https://api.github.com/repos/${repo}/contents/${encodedPath}`, { headers, cache: 'no-store' });
    if (!response.ok) {
        const hints = {
            401: 'the token was rejected (wrong or expired)',
            403: 'GitHub refused (token permissions or rate limit)',
            404: 'file not found, or the token can\'t see this repo',
        };
        throw new Error(`GitHub answered ${response.status}${hints[response.status] ? `: ${hints[response.status]}` : ''}`);
    }

    let preset;
    try {
        preset = JSON.parse(await response.text());
    } catch {
        throw new Error('not valid JSON');
    }
    if (!preset || typeof preset !== 'object' || (!Array.isArray(preset.prompts) && !Array.isArray(preset.prompt_order))) {
        throw new Error('doesn\'t look like a chat completion preset');
    }
    return preset;
}

/**
 * Downloads the given preset files and replaces the ones that differ.
 * @param {HTMLElement} container The extension's settings container
 * @param {string[]} paths File paths in the repo
 */
export async function updatePresetsFromGithub(container, paths) {
    if (busy) return;
    const settings = extension_settings[extensionName] || {};
    const token = (settings.githubToken || '').trim();
    const repo = (settings.githubRepo || '').trim()
        .replace(/^https?:\/\/github\.com\//i, '')
        .replace(/\.git$/i, '')
        .replace(/\/+$/, '');

    if (!/^[^/\s]+\/[^/\s]+$/.test(repo) || paths.length === 0) {
        setStatus(container, 'Fill in the repo (owner/name) and at least one file under GitHub settings.', 'orange');
        return;
    }

    const context = SillyTavern.getContext();
    const presetManager = context.getPresetManager('openai');
    if (!presetManager) {
        setStatus(container, 'SillyTavern\'s chat completion preset manager is not available.', 'red');
        return;
    }

    busy = true;
    setButtonsDisabled(container, true);
    setStatus(container, 'Checking GitHub…');

    try {
        // 1. Download everything and compare with the saved copies.
        //    For the active preset, also compare the prompts SillyTavern is
        //    actually running (its working copy), so unsaved prompt edits count.
        const { presets, preset_names } = presetManager.getPresetList();
        const activeName = presetManager.getSelectedPresetName?.();
        const working = context.chatCompletionSettings;
        const promptsOnly = (p) => canonical({ prompts: p?.prompts ?? [], prompt_order: p?.prompt_order ?? [] });

        const results = await Promise.all(paths.map(async (filePath) => {
            const name = presetNameFromPath(filePath);
            try {
                const preset = await downloadPreset(repo, token, filePath);
                const exists = Object.prototype.hasOwnProperty.call(preset_names, name);
                const savedMatches = exists && canonical(presets[preset_names[name]]) === canonical(preset);
                const unsavedEdits = name === activeName && !!working && promptsOnly(working) !== promptsOnly(preset);
                return { filePath, name, preset, isNew: !exists, unsavedEdits, unchanged: savedMatches && !unsavedEdits };
            } catch (error) {
                return { filePath, name, error: error.message };
            }
        }));

        const changed = results.filter(r => !r.error && !r.unchanged);
        const lines = new Map(results.map(r => [r.name,
            r.error ? `✗ ${r.name}: ${r.error}` : r.unchanged ? `= ${r.name}: already up to date` : '']));

        // 2. Nothing to do?
        if (changed.length === 0) {
            const failed = results.some(r => r.error);
            setStatus(container, [...lines.values()], failed ? 'orange' : 'green');
            if (!failed) toastr.info(results.length > 1 ? 'All presets are up to date.' : 'Already up to date.', 'Presets from GitHub');
            return;
        }

        // 3. Confirm the ones that will change.
        const activeChanged = changed.some(r => r.name === activeName);
        const list = changed.map(r => `<li><b>${escapeHtml(r.name)}</b>${r.isNew ? ' (new)' : ''}${r.name === activeName ? (r.unsavedEdits ? ' (your active preset, has unsaved changes)' : ' (your active preset)') : ''}</li>`).join('');
        const confirmed = await context.callGenericPopup(
            `Replace these presets in SillyTavern with the versions from GitHub?<ul>${list}</ul>` +
            'Changes made to them in SillyTavern and not pushed to GitHub will be lost.' +
            (activeChanged ? '<br><br>Your active preset will be reloaded, so unsaved edits to it are lost too.' : ''),
            context.POPUP_TYPE.CONFIRM,
        );
        if (!confirmed) {
            for (const r of changed) lines.set(r.name, `– ${r.name}: newer version on GitHub, not updated`);
            setStatus(container, [...lines.values()]);
            return;
        }

        // 4. Save each changed preset. skipUpdate stops SillyTavern switching to it.
        let anyNew = false;
        for (const r of changed) {
            try {
                await presetManager.savePreset(r.name, r.preset, { skipUpdate: true });

                // Replace the browser copy outright (no merge).
                const list = presetManager.getPresetList();
                if (Object.prototype.hasOwnProperty.call(list.preset_names, r.name)) {
                    list.presets[list.preset_names[r.name]] = r.preset;
                } else {
                    anyNew = true;
                    list.presets.push(r.preset);
                    const index = list.presets.length - 1;
                    list.preset_names[r.name] = index;
                    const select = document.getElementById('settings_preset_openai');
                    if (select) {
                        const option = document.createElement('option');
                        option.value = String(index);
                        option.textContent = r.name;
                        select.appendChild(option);
                    }
                }

                // The active preset runs from a working copy: select it again so the new version is used.
                if (r.name === activeName) {
                    await presetManager.selectPreset(presetManager.findPreset(r.name));
                    lines.set(r.name, `✓ ${r.name}: updated and reloaded`);
                } else {
                    lines.set(r.name, `✓ ${r.name}: updated${r.isNew ? ' (new preset)' : ''}`);
                }
                debugLog(`[${extensionName}] Preset "${r.name}" replaced from ${repo}/${r.filePath}`);
            } catch (error) {
                console.error(`[${extensionName}] Saving preset "${r.name}" failed:`, error);
                lines.set(r.name, `✗ ${r.name}: saving failed (${error.message})`);
            }
        }

        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const failed = [...lines.values()].some(l => l.startsWith('✗'));
        setStatus(container, [...lines.values(), `(${time})`], failed ? 'orange' : 'green');
        const updatedCount = [...lines.values()].filter(l => l.startsWith('✓')).length;
        if (updatedCount > 0) toastr.success(`${updatedCount} preset${updatedCount > 1 ? 's' : ''} updated from GitHub.`, 'Presets from GitHub');

        if (anyNew) await updateSettingsUI();
    } catch (error) {
        console.error(`[${extensionName}] GitHub preset update failed:`, error);
        setStatus(container, `✗ ${error.message}`, 'red');
        toastr.error(error.message, 'Preset update failed');
    } finally {
        busy = false;
        setButtonsDisabled(container, false);
    }
}

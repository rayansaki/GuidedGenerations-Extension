import { eventSource, saveSettingsDebounced } from '../../../../script.js'; // For event handling (will use later)
// Removed the incorrect SillyTavern import

// Import button logic from separate modules
import { simpleSend } from './scripts/simpleSend.js';
import { recoverInput } from './scripts/inputRecovery.js';
import { guidedResponse } from './scripts/guidedResponse.js';
import { guidedSwipe } from './scripts/guidedSwipe.js';
import { guidedContinue, undoLastGuidedAddition, revertToOriginalGuidedContinue, initGuidedContinueListeners } from './scripts/guidedContinue.js'; // Added initGuidedContinueListeners, undoLastGuidedAddition, revertToOriginalGuidedContinue
import { guidedImpersonate } from './scripts/guidedImpersonate.js';
import { guidedImpersonate2nd } from './scripts/guidedImpersonate2nd.js'; // Import 2nd
import { guidedImpersonate3rd } from './scripts/guidedImpersonate3rd.js'; // Import 3rd
import { toggleQuickSwapMenu, getQuickSwapTitle } from './scripts/tools/quickSwap.js'; // [Fork addition] Quick swap
// Import necessary functions/objects from SillyTavern
import { getContext, loadExtensionSettings, extension_settings, renderExtensionTemplateAsync } from '../../../extensions.js'; 
// Import Preset Manager
import { getPresetManager } from '../../../../scripts/preset-manager.js';
import { loadSettingsPanel } from './scripts/settingsPanel.js';
import { showVersionNotification } from './scripts/ui/versionNotificationPopup.js';
import { getProfileList, getCurrentProfile, getPromptValue } from './scripts/persistentGuides/guideExports.js';

// --- Shared State for Impersonation Input Recovery ---
let previousImpersonateInput = ''; // Input before the last impersonation
let lastImpersonateResult = '';    // Input after the last impersonation

export function getPreviousImpersonateInput() {
    return previousImpersonateInput;
}
export function setPreviousImpersonateInput(value) {
    previousImpersonateInput = value;
}
export function getLastImpersonateResult() {
    return lastImpersonateResult;
}
export function setLastImpersonateResult(value) {
    lastImpersonateResult = value;
}
// --- End Shared State ---

export const extensionName = "GuidedGenerations-Extension"; // Use the simple name as the internal identifier
// const extensionFolderPath = `scripts/extensions/third-party/${extensionName}`; // No longer needed

let isSending = false;

// Debug message capture array - only populated when debug mode is enabled
let debugMessages = [];

/**
 * Captures debug messages when debug mode is enabled
 * @param {string} level - The log level (log, warn, error)
 * @param {...any} args - Arguments to log
 */
function captureDebugMessage(level, ...args) {
    if (extension_settings[extensionName]?.debugMode) {
        const timestamp = new Date().toISOString();
        
        // Get stack trace information
        const stack = new Error().stack;
        let fileInfo = 'Unknown';
        let lineInfo = 'Unknown';
        
        if (stack) {
            // Parse stack trace to find the calling function
            const stackLines = stack.split('\n');
            // Look for the first line that's not from this file or the debug functions
            for (let i = 1; i < stackLines.length; i++) {
                const line = stackLines[i];
                if (line && !line.includes('captureDebugMessage') && !line.includes('debugLog') && !line.includes('debugWarn')) {
                    // Extract file and line info from stack trace
                    const match = line.match(/\((.+):(\d+):(\d+)\)/) || line.match(/at (.+):(\d+):(\d+)/);
                    if (match) {
                        const fullPath = match[1];
                        // Extract just the filename from the full path
                        const fileName = fullPath.split('/').pop() || fullPath.split('\\').pop() || fullPath;
                        fileInfo = fileName;
                        lineInfo = match[2];
                        break;
                    }
                }
            }
        }
        
        const message = {
            timestamp,
            level,
            file: fileInfo,
            line: lineInfo,
            args: args.map(arg => {
                if (typeof arg === 'object' && arg !== null) {
                    try {
                        return JSON.stringify(arg, null, 2);
                    } catch (e) {
                        return String(arg);
                    }
                }
                return String(arg);
            })
        };
        debugMessages.push(message);
        
        // Keep only the last 1000 messages to prevent memory issues
        if (debugMessages.length > 1000) {
            debugMessages = debugMessages.slice(-1000);
        }
    }
}

/**
 * Conditional logging utility that only logs when debug mode is enabled
 * @param {...any} args - Arguments to log (same as console.log)
 */
export function debugLog(...args) {
    if (extension_settings[extensionName]?.debugMode) {
        captureDebugMessage('log', ...args);
        console.log(`[${extensionName}][DEBUG]`, ...args);
    }
}

/**
 * Conditional warning utility that only logs when debug mode is enabled
 * @param {...any} args - Arguments to log (same as console.warn)
 */
export function debugWarn(...args) {
    if (extension_settings[extensionName]?.debugMode) {
        captureDebugMessage('warn', ...args);
        console.warn(`[${extensionName}][DEBUG]`, ...args);
    }
}

/**
 * Conditional error utility that only logs when debug mode is enabled
 * @param {...any} args - Arguments to log (same as console.error)
 */
export function debugError(...args) {
    if (extension_settings[extensionName]?.debugMode) {
        captureDebugMessage('error', ...args);
        console.error(`[${extensionName}][DEBUG]`, ...args);
    }
}

/**
 * Gets all captured debug messages
 * @returns {Array} Array of debug message objects
 */
export function getDebugMessages() {
    return [...debugMessages]; // Return a copy to prevent external modification
}

/**
 * Clears all captured debug messages
 */
export function clearDebugMessages() {
    debugMessages = [];
}

/**
 * Gets debug messages as formatted text
 * @returns {string} Formatted debug messages
 */
export function getDebugMessagesAsText() {
    return debugMessages.map(msg => {
        const level = msg.level.toUpperCase().padEnd(5);
        const fileLine = `${msg.file}:${msg.line}`.padEnd(20);
        return `[${msg.timestamp}] ${level} [${fileLine}] ${msg.args.join(' ')}`;
    }).join('\n');
} 
// Removed storedInput as recovery now uses stscript global vars

export const defaultSettings = {
    showImpersonate1stPerson: true, // Default on
    showImpersonate2ndPerson: false, // Default off
    showImpersonate3rdPerson: false, // Default off
    showGuidedContinue: false, // Default off for Guided Continue
    showGuidedResponse: true, // Default on for Guided Response
    showGuidedSwipe: true, // Default on for Guided Swipe
    showSimpleSendButton: false, // Individual tool button toggles
    showRecoverInputButton: false,
    showClearInputButton: false,
    showUndoButton: false, // Default off for Undo Last Addition button
    showRevertButton: false, // Default off for Revert to Original button
    integrateQrBar: true, // Default on: Toggle for QR bar integration
    debugMode: false, // Default off: Toggle for debug logging
    injectionEndRole: 'system', // NEW SETTING: Default role for non-chat injections
    profileImpersonate1st: '', // Profile for Impersonate 1st Person
    presetImpersonate1st: '',
    profileImpersonate1stApiType: '', // API type for Impersonate 1st Person profile
    profileImpersonate2nd: '', // Profile for Impersonate 2nd Person
    presetImpersonate2nd: '',
    profileImpersonate2ndApiType: '', // API type for Impersonate 2nd Person profile
    profileImpersonate3rd: '', // Profile for Impersonate 3rd Person
    presetImpersonate3rd: '',
    profileImpersonate3rdApiType: '', // API type for Impersonate 3rd Person profile
    // [Fork addition] Update a preset from GitHub
    githubToken: '',
    githubRepo: 'rayansaki/Rayan-presets',
    githubPresetPaths: 'Stitch-Prompt.json\nTRACKERLESS IMPERSONATE.json',
    // [Fork addition] Impersonate 3rd quick swap (5 slots)
    showQuickSwapButton: true,
    quickSwapName1: '',
    profileQuickSwap1: '',
    presetQuickSwap1: '',
    quickSwapName2: '',
    profileQuickSwap2: '',
    presetQuickSwap2: '',
    quickSwapName3: '',
    profileQuickSwap3: '',
    presetQuickSwap3: '',
    quickSwapName4: '',
    profileQuickSwap4: '',
    presetQuickSwap4: '',
    quickSwapName5: '',
    profileQuickSwap5: '',
    presetQuickSwap5: '',
    // Guide prompt overrides
    promptImpersonate1st: 'Write in first Person perspective from {{user}}. {{input}}',
    promptImpersonate2nd: 'Write in second Person perspective from {{user}}, using you/yours for {{user}}. {{input}}',
    promptImpersonate3rd: 'Write in third Person perspective from {{user}} using third-person pronouns for {{user}}. {{input}}',
    promptGuidedResponse: '[Take the following into special consideration for your next message: {{input}}]',
    promptGuidedSwipe: '[Take the following into special consideration for your next message: {{input}}]',
    promptGuidedContinue: '[Continue the story based on the following input: {{input}}]', // Default prompt override for Guided Continue
    // Raw flags for prompt overrides
    // Depth settings for prompt overrides
    depthPromptGuidedResponse: 0,
    depthPromptGuidedSwipe: 0,
    LastPatchNoteVersion: '1.7.1' // Default extension version for patch notes
};

const PROMPT_SETTING_KEYS = [
    'promptImpersonate1st',
    'promptImpersonate2nd',
    'promptImpersonate3rd',
    'promptGuidedResponse',
    'promptGuidedSwipe',
    'promptGuidedContinue',
];

function getPromptOverrideSettingKey(promptKey) {
    return `use${promptKey.charAt(0).toUpperCase()}${promptKey.slice(1)}SettingOverride`;
}

const PROMPT_OVERRIDE_SETTING_KEYS = PROMPT_SETTING_KEYS.map(getPromptOverrideSettingKey);

// [Fork trim] Saved settings of features removed from this fork. Deleted on load.
const REMOVED_FEATURE_STEMS = ['Clothes', 'State', 'Thinking', 'Situational', 'Rules', 'Custom', 'Corrections', 'SeparatedThinking', 'Spellchecker', 'EditIntros', 'CustomAuto', 'Fun', 'TrackerDetermine', 'TrackerUpdate', 'Tracker'];
const REMOVED_SETTING_KEYS = new Set([
    'autoTriggerClothes', 'autoTriggerState', 'autoTriggerThinking', 'autoTriggerSeparatedThinking', 'enableAutoCustomAutoGuide',
    'showEditIntrosButton', 'showCorrectionsButton', 'showSeparatedThinkingButton', 'showSpellcheckerButton',
    'githubPresetPath', // replaced by githubPresetPaths
    'showPersistentGuidesMenu', 'persistentGuidesInChatlog', 'internalHelperPresetMaxTokens', 'internalHelperPresetMaxContext',
    'usePresetCustomAuto', 'customAutoGuidePrompt', getPromptOverrideSettingKey('customAutoGuidePrompt'),
    ...REMOVED_FEATURE_STEMS.flatMap(stem => [
        `profile${stem}`, `preset${stem}`, `profile${stem}ApiType`,
        `prompt${stem}`, `rawPrompt${stem}`, `depthPrompt${stem}`,
        getPromptOverrideSettingKey(`prompt${stem}`),
    ]),
]);

function removeObsoleteSettings() {
    const settings = extension_settings[extensionName];
    if (!settings) return;
    let removed = 0;
    for (const key of Object.keys(settings)) {
        if (REMOVED_SETTING_KEYS.has(key)) {
            delete settings[key];
            removed++;
        }
    }
    if (removed > 0) {
        debugLog(`[${extensionName}] Removed ${removed} saved settings of features no longer in this fork.`);
        saveSettingsDebounced();
    }
}
// Default ON: prompts.json is used by default. Unchecking the box (false)
// means the user wants to keep using their internal saved prompt value
// instead of the file (e.g. custom prompts carried over from older versions).
for (const key of PROMPT_OVERRIDE_SETTING_KEYS) {
    defaultSettings[key] = true;
}

/**
 * Checks if the current chat context is a group chat.
 * @returns {boolean} True if it is a group chat, false otherwise.
 */
export function isGroupChat() {
    try {
        const context = getContext(); // Use imported getContext
        return !!context.groupId; // groupId will be a string ID if group, otherwise null/undefined
    } catch (error) {
        console.error(`${extensionName}: Error checking group chat status:`, error);
        return false; // Assume not a group chat on error
    }
}

async function loadSettings() {
    extension_settings[extensionName] = extension_settings[extensionName] || {};

    // Check if settings are empty and initialize with defaults
    // This simplified approach assumes defaults are complete.
    if (Object.keys(extension_settings[extensionName]).length === 0) {
        debugLog(`Initializing settings with defaults.`);
        Object.assign(extension_settings[extensionName], defaultSettings);
    } else {
         debugLog(`Settings already loaded, ensuring all keys exist.`);
        // Ensure all default keys exist (migration / update handling)
        for (const key in defaultSettings) {
            if (extension_settings[extensionName][key] === undefined) {
                debugWarn(`Setting key "${key}" missing, adding default value: ${defaultSettings[key]}`);
                extension_settings[extensionName][key] = defaultSettings[key];
            }
        }
    }

    // Handle backward compatibility for profile settings
    migrateProfileSettings();
    migratePromptSettings();
    removeObsoleteSettings(); // [Fork trim]
    
    // Debug logging for presetFun specifically
    debugLog(`presetFun setting value:`, extension_settings[extensionName].presetFun);
    debugLog(`presetFun default value:`, defaultSettings.presetFun);

    debugLog(`Current settings:`, extension_settings[extensionName]);

    // Show debug mode status in normal console log
    const debugStatus = extension_settings[extensionName]?.debugMode ? 'ACTIVE' : 'INACTIVE';
    console.log(`${extensionName}: Debug logging is ${debugStatus}`);

    // No need to update UI here, updateSettingsUI will be called separately after template render
}

/**
 * Migrates existing settings to include profile fields for backward compatibility
 */
function migrateProfileSettings() {
    const settings = extension_settings[extensionName];
    if (!settings) return;
    
    // List of all preset keys that need corresponding profile keys
    const presetKeys = [
        'presetImpersonate1st', 'presetImpersonate2nd', 'presetImpersonate3rd',
    ];
    
    presetKeys.forEach(presetKey => {
        const profileKey = presetKey.replace('preset', 'profile');
        
        // If profile key doesn't exist but preset key does, set profile to empty (current profile)
        if (settings[presetKey] !== undefined && settings[profileKey] === undefined) {
            settings[profileKey] = '';
            debugLog(`[${extensionName}] Migrated ${profileKey} to empty (current profile) for backward compatibility`);
        }
    });
}

function migratePromptSettings() {
    const settings = extension_settings[extensionName];
    if (!settings) return;

    // Ensure the "Use prompts.json" flag defaults to true for any prompt
    // that hasn't had it explicitly set yet. This keeps existing custom
    // prompts working while making prompts.json the default source.
    for (const key of PROMPT_SETTING_KEYS) {
        const overrideSettingKey = getPromptOverrideSettingKey(key);
        if (settings[overrideSettingKey] === undefined) {
            settings[overrideSettingKey] = true;
        }
    }
}

async function updateSettingsUI() {
    const settingsPanelId = `extension_settings_${extensionName}`;
    const container = document.getElementById(settingsPanelId);
    if (container) {
        debugLog(`Updating UI elements from settings.`);
        Object.keys(defaultSettings).forEach(key => {
            const checkbox = container.querySelector(`input[name="${key}"]`);
            if (checkbox) {
                // Check if the setting exists before trying to access it
                if (extension_settings[extensionName] && extension_settings[extensionName].hasOwnProperty(key)) {
                     checkbox.checked = extension_settings[extensionName][key];
                } else {
                    debugWarn(`Setting key "${key}" not found in loaded settings during UI update. Using default: ${defaultSettings[key]}`);
                    checkbox.checked = defaultSettings[key]; // Use default if missing
                }
            } else {
                 // Allow this warning during initial load before template might be ready
                 // console.warn(`${extensionName}: Could not find checkbox for setting "${key}" during updateSettingsUI.`);
            }
        });

        // Update checkboxes
        document.querySelectorAll('.gg-setting-input[type="checkbox"]').forEach(checkbox => {
            const settingName = checkbox.name;
            if (settingName in extension_settings[extensionName]) {
                checkbox.checked = extension_settings[extensionName][settingName];
            }
        });

        // Update the new dropdown
        const injectionRoleSelect = document.getElementById('gg_injectionEndRole');
        if (injectionRoleSelect && extension_settings[extensionName].injectionEndRole) {
            injectionRoleSelect.value = extension_settings[extensionName].injectionEndRole;
        }

        // Populate profile dropdowns
        try {
            const profileList = await getProfileList();
            debugLog(`[${extensionName}] Profile list received:`, profileList);
            
            const profileKeys = [
             'profileImpersonate1st','profileImpersonate2nd','profileImpersonate3rd',
             'profileQuickSwap1','profileQuickSwap2','profileQuickSwap3','profileQuickSwap4','profileQuickSwap5'
            ];
            
            profileKeys.forEach(key => {
                const select = document.getElementById(key);
                if (select) {
                    // Clear existing options
                    select.innerHTML = '<option value="">None</option>';
                    
                    // Add profile options
                    if (Array.isArray(profileList) && profileList.length > 0) {
                        profileList.forEach(profileName => {
                            const option = document.createElement('option');
                            option.value = profileName;
                            option.textContent = profileName;
                            select.appendChild(option);
                        });
                        debugLog(`[${extensionName}] Added ${profileList.length} profiles to ${key}`);
                    } else {
                        debugLog(`[${extensionName}] No profiles available for ${key}, profileList:`, profileList);
                    }
                    
                    // Set current value
                    select.value = extension_settings[extensionName][key] ?? defaultSettings[key] ?? '';
                } else {
                    debugLog(`[${extensionName}] Profile select element not found for ${key}`);
                }
            });
        } catch (error) {
            console.error(`[${extensionName}] Error populating profile dropdowns:`, error);
        }

        // Populate preset dropdowns with correct presets for selected profiles
        ['presetImpersonate1st','presetImpersonate2nd','presetImpersonate3rd',
         'presetQuickSwap1','presetQuickSwap2','presetQuickSwap3','presetQuickSwap4','presetQuickSwap5'
        ].forEach(async (key) => {
            const select = document.getElementById(key);
            if (select) {
                // Use the improved populatePresetDropdown function that checks for selected profiles
                await populatePresetDropdown(select);
                
                // Set current value after populating
                select.value = extension_settings[extensionName][key] ?? defaultSettings[key] ?? '';
            }
        });

        // Populate guide prompt override textareas
        for (const key of ['promptImpersonate1st','promptImpersonate2nd','promptImpersonate3rd','promptGuidedResponse','promptGuidedSwipe','promptGuidedContinue']) {
            const textarea = document.getElementById(`gg_${key}`);
            if (textarea) {
                textarea.value = await getPromptValue(key, defaultSettings[key] ?? '', {
                    settings: extension_settings[extensionName],
                });
            }
        }

        // Populate depth number input fields
        ['depthPromptGuidedResponse', 'depthPromptGuidedSwipe'].forEach(key => {
            const input = document.getElementById(`gg_${key}`);
            if (input) {
                input.value = extension_settings[extensionName][key] ?? defaultSettings[key] ?? 0; // Default to 0 if undefined
            }
        });

        // [Fork addition] Quick swap slot names
        for (let i = 1; i <= 5; i++) {
            const input = document.getElementById(`gg_quickSwapName${i}`);
            if (input) input.value = extension_settings[extensionName][`quickSwapName${i}`] ?? '';
        }

        debugLog(`${extensionName}: Settings UI updated.`);
    } else {
        debugWarn(`${extensionName}: Settings container #${settingsPanelId} not found during updateSettingsUI.`);
    }
}

/**
 * Adds event listeners to the settings panel elements after they are loaded.
 * Uses event delegation on the container.
 */
const addSettingsEventListeners = () => {
    // Get the specific container for this extension's settings
    const containerId = `extension_settings_${extensionName}`;
    const settingsContainer = document.getElementById(containerId);

    if (settingsContainer) {
        debugLog(`[${extensionName}] Adding delegated event listener to #${containerId}`);
        // Remove any potentially existing listener first to avoid duplicates on reload
        settingsContainer.removeEventListener('change', handleSettingsChangeDelegated);
        // Add the delegated listener
        settingsContainer.addEventListener('change', handleSettingsChangeDelegated);
    } else {
        console.error(`[${extensionName}] Could not find settings container #${containerId} to attach listeners.`);
    }
};

/**
 * Delegated event handler for settings changes within the container.
 * @param {Event} event The event object
 */
const handleSettingsChangeDelegated = async (event) => {
    // Check if the changed element has the correct class
    if (event.target.classList.contains('gg-setting-input')) {
        debugLog(`[${extensionName}] Delegated change event detected on:`, event.target);
        handleSettingChange(event); // Call the original handler

        // Special handling for button visibility settings after change
        if (event.target.name === 'showSwipeButton') {
            const button = document.getElementById('guided_swipe_button');
            if (button) button.style.display = event.target.checked ? '' : 'none';
        }
        if (event.target.name === 'showResponseButton') {
            const button = document.getElementById('guided_response_button');
            if (button) button.style.display = event.target.checked ? '' : 'none';
        }
        if (event.target.name === 'showGuidedContinue') {
            const button = document.getElementById('gg_continue_button');
            if (button) button.style.display = event.target.checked ? '' : 'none';
        }
        
        // Special handling for profile dropdowns - repopulate preset dropdowns when profile changes
        if (event.target.name && event.target.name.startsWith('profile')) {
            const guideName = event.target.name.replace('profile', '');
            const presetSelect = document.getElementById(`preset${guideName}`);
            if (presetSelect) {
                // Store the API type for this profile
                const selectedProfile = event.target.value;
                if (selectedProfile && selectedProfile.trim() !== '') {
                    // Get and store the API type for this profile
                    const { getProfileApiType } = await import('./scripts/persistentGuides/guideExports.js');
                    const apiType = await getProfileApiType(selectedProfile);
                    
                    if (apiType) {
                        const apiTypeFieldName = `${event.target.name}ApiType`;
                        extension_settings[extensionName][apiTypeFieldName] = apiType;
                        debugLog(`[${extensionName}] Stored API type "${apiType}" for profile "${selectedProfile}"`);
                    }
                } else if (extension_settings[extensionName]) {
                    const apiTypeFieldName = `${event.target.name}ApiType`;
                    extension_settings[extensionName][apiTypeFieldName] = '';
                }
                
                // Update the preset dropdown
                await handleProfileChangeForPresets(selectedProfile, presetSelect);

                // [Fork fix] Rebuilding the list resets the dropdown to "None".
                // Put the saved preset back if the new profile can use it;
                // otherwise clear it so the setting matches what's shown.
                if (selectedProfile && selectedProfile.trim() !== '') {
                    const presetSettingName = presetSelect.name || `preset${guideName}`;
                    const savedPreset = extension_settings[extensionName]?.[presetSettingName] ?? '';
                    if (savedPreset) {
                        const stillAvailable = Array.from(presetSelect.options).some(o => o.value === savedPreset);
                        if (stillAvailable) {
                            presetSelect.value = savedPreset;
                        } else {
                            presetSelect.value = '';
                            extension_settings[extensionName][presetSettingName] = '';
                            saveSettingsDebounced();
                            toastr.info(`Preset "${savedPreset}" isn't available for profile "${selectedProfile}", so it was cleared.`, 'Guided Generations');
                        }
                    }
                }

                // If profile is set to None, also clear the underlying preset setting.
                // Without this, the dropdown text can show "None" while settings still
                // retain the old preset id/name in the background.
                if (!selectedProfile || selectedProfile.trim() === '') {
                    const presetSettingName = presetSelect.name || `preset${guideName}`;
                    presetSelect.value = '';
                    if (extension_settings[extensionName]) {
                        extension_settings[extensionName][presetSettingName] = '';
                        saveSettingsDebounced();
                    }
                    debugLog(`[${extensionName}] Cleared ${presetSettingName} because ${event.target.name} was set to None.`);
                }
            }
        }
    }
};

// Separate handler function for clarity
function handleSettingChange(event) {
    const target = event.target;
    const settingName = target.name;
    let settingValue;

    if (target.type === 'checkbox') {
        settingValue = target.checked;
    } else if (target.tagName === 'SELECT') { // Handle dropdowns
        settingValue = target.value;
        
        // Handle preset and profile dropdowns - no validation needed as values are preset IDs or profile names
        const presetFields = ['presetImpersonate1st', 'presetImpersonate2nd', 'presetImpersonate3rd', 'presetQuickSwap1', 'presetQuickSwap2', 'presetQuickSwap3', 'presetQuickSwap4', 'presetQuickSwap5'];
        const profileFields = ['profileImpersonate1st', 'profileImpersonate2nd', 'profileImpersonate3rd', 'profileQuickSwap1', 'profileQuickSwap2', 'profileQuickSwap3', 'profileQuickSwap4', 'profileQuickSwap5'];
        if (presetFields.includes(settingName) || profileFields.includes(settingName)) {
            // Values are preset IDs (numbers) or profile names, no pipe validation needed
            settingValue = settingValue.trim();
        }
    } else if (target.tagName === 'INPUT' && target.type === 'text') {
        settingValue = target.value;
        if (typeof settingValue === 'string') {
            settingValue = settingValue.trim().replace(/\r?\n/g, '\n');
            
            // Validate preset fields to prevent pipe characters
            const presetFields = ['presetImpersonate1st', 'presetImpersonate2nd', 'presetImpersonate3rd', 'presetQuickSwap1', 'presetQuickSwap2', 'presetQuickSwap3', 'presetQuickSwap4', 'presetQuickSwap5'];
            if (presetFields.includes(settingName) && settingValue.includes('|')) {
                console.warn(`${extensionName}: Preset value cannot contain pipe character (|)`);
                // Remove pipe characters and update the input field
                settingValue = settingValue.replace(/\|/g, '');
                target.value = settingValue;
            }
        }
    } else if (target.tagName === 'TEXTAREA') {
        settingValue = target.value;
        if (typeof settingValue === 'string') {
            settingValue = settingValue.trim().replace(/\r?\n/g, '\n');
            
            // Validate preset fields to prevent pipe characters
            const presetFields = ['presetImpersonate1st', 'presetImpersonate2nd', 'presetImpersonate3rd', 'presetQuickSwap1', 'presetQuickSwap2', 'presetQuickSwap3', 'presetQuickSwap4', 'presetQuickSwap5'];
            if (presetFields.includes(settingName) && settingValue.includes('|')) {
                console.warn(`${extensionName}: Preset value cannot contain pipe character (|)`);
                // Remove pipe characters and update the input field
                settingValue = settingValue.replace(/\|/g, '');
                target.value = settingValue;
            }
        }
    } else if (target.type === 'number') {
        const numValue = parseFloat(target.value);
        settingValue = isNaN(numValue) ? 0 : numValue;
    } else {
        console.warn(`${extensionName}: Unhandled setting type: ${target.type}`);
        return; // Don't save if it's not a recognized type
    }

    debugLog(`Setting Changed: ${settingName} = ${settingValue} (Type: ${typeof settingValue})`);

    if (extension_settings[extensionName]) {
        extension_settings[extensionName][settingName] = settingValue;
        if (target.tagName === 'TEXTAREA' && PROMPT_SETTING_KEYS.includes(settingName)) {
            // Editing the prompt means the user wants to use their edited
            // internal value instead of prompts.json — uncheck "Use prompts.json".
            const overrideSettingName = getPromptOverrideSettingKey(settingName);
            extension_settings[extensionName][overrideSettingName] = false;
            const overrideCheckbox = document.querySelector(`input[name="${overrideSettingName}"]`);
            if (overrideCheckbox) {
                overrideCheckbox.checked = false;
            }
        }
        if (PROMPT_OVERRIDE_SETTING_KEYS.includes(settingName)) {
            setTimeout(() => updateSettingsUI(), 0);
        }
        debugLog(`> Updated setting: Key='${settingName}', New Value='${settingValue}'`);
        debugLog(`> Current extension_settings[${extensionName}]:`, JSON.stringify(extension_settings[extensionName]));
        saveSettingsDebounced(); // Save after updating the specific key

        // *** ADDED: Refresh buttons after setting change ***
        updateExtensionButtons();
    } else {
        console.error(`[${extensionName}] Error: extension_settings[${extensionName}] is undefined.`);
    }
}

/**
 * Handles profile change for presets - populates preset dropdown based on selected profile's API type
 * @param {string} selectedProfile - The selected profile name
 * @param {HTMLElement} presetDropdown - The preset dropdown element to populate
 */
async function handleProfileChangeForPresets(selectedProfile, presetDropdown) {
    try {
        debugLog(`[${extensionName}] Profile changed to: "${selectedProfile}", updating preset dropdown...`);
        
        // Clear existing preset options
        presetDropdown.innerHTML = '';
        
        if (!selectedProfile || selectedProfile.trim() === '') {
            debugLog(`[${extensionName}] No profile selected, populating with current profile's presets`);
            await populatePresetDropdown(presetDropdown);
            return;
        }
        
        // Get the API type for the selected profile without switching to it
        const { getProfileApiType, getPresetsForApiType } = await import('./scripts/persistentGuides/guideExports.js');
        const apiType = await getProfileApiType(selectedProfile);
        
        if (!apiType) {
            debugLog(`[${extensionName}] Could not determine API type for profile "${selectedProfile}", using current profile's presets`);
            await populatePresetDropdown(presetDropdown);
            return;
        }
        
        debugLog(`[${extensionName}] Profile "${selectedProfile}" uses API type: "${apiType}"`);
        
        // Get presets for this API type without switching profiles
        const presetList = await getPresetsForApiType(apiType);
        
        if (!presetList) {
            debugLog(`[${extensionName}] Could not get presets for API type "${apiType}", using current profile's presets`);
            await populatePresetDropdown(presetDropdown);
            return;
        }
        
        debugLog(`[${extensionName}] Retrieved ${presetList.preset_names?.length || 0} presets for API type "${apiType}"`);
        
        // Populate the preset dropdown with the API-specific presets
        await populatePresetDropdownWithList(presetDropdown, presetList);
        
    } catch (error) {
        console.error(`[${extensionName}] Error handling profile change for presets:`, error);
        // Fallback to current profile's presets
        await populatePresetDropdown(presetDropdown);
    }
}



/**
 * Populates a preset dropdown with a specific preset list
 * @param {HTMLElement} presetSelect - The preset select element to populate
 * @param {Object} presetList - The preset list to use
 */
function populatePresetDropdownWithList(presetSelect, presetList) {
    // Clear existing options
    presetSelect.innerHTML = '<option value="">None</option>';

    // Check if presetList is valid
    if (!presetList) {
        debugLog(`[${extensionName}] No preset list provided for dropdown population`);
        return;
    }
    
    // Add preset options - handle multiple possible data structures
    if (presetList.preset_names) {
        // Newer format: presetList has preset_names property
        const presetNames = presetList.preset_names;
        if (Array.isArray(presetNames)) {
            // Text Completion format: preset_names is an array of names
            presetNames.forEach((name, index) => {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name;
                presetSelect.appendChild(option);
            });
        } else {
            // Chat Completion format: preset_names is an object with name-to-id mapping.
            // [Fork fix] Store the preset NAME, not its numeric id. SillyTavern
            // renumbers chat presets alphabetically on every page load (and gives
            // newly imported ones a temporary number), so a saved id can point at
            // nothing or at a different preset later.
            Object.entries(presetNames).forEach(([name]) => {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name;
                presetSelect.appendChild(option);
            });

            // One-time migration: convert an old numeric id to the name it points at now.
            const settingKey = presetSelect?.name || presetSelect?.id || '';
            const settings = extension_settings[extensionName];
            const savedValue = settings?.[settingKey];
            if (settings && typeof savedValue === 'string' && /^\d+$/.test(savedValue.trim())) {
                const match = Object.entries(presetNames).find(([, id]) => String(id) === savedValue.trim());
                if (match) {
                    settings[settingKey] = match[0];
                    saveSettingsDebounced();
                    debugLog(`[${extensionName}] Migrated ${settingKey} from id "${savedValue}" to name "${match[0]}"`);
                }
            }
        }
    } else if (Array.isArray(presetList)) {
        // Legacy format: presetList is an array of objects with id and name properties
        presetList.forEach(preset => {
            if (preset.name && preset.id !== undefined) {
                const option = document.createElement('option');
                option.value = preset.id;
                option.textContent = preset.name;
                presetSelect.appendChild(option);
            }
        });
    } else {
        debugLog(`[${extensionName}] Unknown preset list format:`, presetList);
    }
}

// Function to create and add buttons based on settings
function updateExtensionButtons() {
    const settings = extension_settings[extensionName];
    if (!settings) {
        console.error(`${extensionName}: Settings not loaded, cannot update buttons.`);
        return;
    }
    console.log(`${extensionName}: Updating extension buttons based on settings...`, settings);

    // --- Right Side: Action Buttons (Now in Container Below Input) --- 
    const sendForm = document.getElementById('send_form');
    const nonQRFormItems = document.getElementById('nonQRFormItems');

    if (!sendForm || !nonQRFormItems) {
        console.error(`${extensionName}: Could not find #send_form or #nonQRFormItems. Cannot add button container.`);
        return;
    }

    // --- Get or Create the Action Button Container --- 
    let buttonContainer = document.getElementById('gg-action-button-container');
    if (!buttonContainer) {
        buttonContainer = document.createElement('div');
        buttonContainer.id = 'gg-action-button-container';
        buttonContainer.className = 'gg-action-buttons-container'; // Add class for styling
        // Insert the container AFTER nonQRFormItems within send_form
        nonQRFormItems.parentNode.insertBefore(buttonContainer, nonQRFormItems.nextSibling);
        console.log(`${extensionName}: Created action button container below input area. - TESTING CHANGES TRANSFER`);
    }

    // Clear the container before adding/arranging buttons
    buttonContainer.innerHTML = '';

    // Create a separate container for menu buttons (left side)
    const menuButtonsContainer = document.createElement('div');
    menuButtonsContainer.id = 'gg-menu-buttons-container';
    menuButtonsContainer.className = 'gg-menu-buttons-container';
    
    // Create a separate container for action buttons (right side)
    const actionButtonsContainer = document.createElement('div');
    actionButtonsContainer.id = 'gg-regular-buttons-container';
    actionButtonsContainer.className = 'gg-regular-buttons-container';
    
    // Create a spacer/QR container that will either hold QR buttons or just provide spacing
    const qrContainer = document.createElement('div');
    qrContainer.id = 'gg-qr-container';
    qrContainer.className = 'gg-qr-container';
    
    // Add all three containers to the main button container in the correct order
    buttonContainer.appendChild(menuButtonsContainer);
    buttonContainer.appendChild(qrContainer);
    buttonContainer.appendChild(actionButtonsContainer);
    
    // --- Create GG Tools Menu Button (Wand) --- 
    let ggMenuButton = document.getElementById('gg_menu_button');
    if (!ggMenuButton) {
        // Create it for the first time
        ggMenuButton = document.createElement('div');
        ggMenuButton.id = 'gg_menu_button';
        ggMenuButton.className = 'gg-menu-button fa-solid fa-bookmark'; // Base classes
        ggMenuButton.classList.add('interactable'); // Make sure it has interactable styles
        ggMenuButton.title = 'Guided Generations Tools';

        const ggToolsMenu = document.createElement('div');
        ggToolsMenu.id = 'gg_tools_menu';
        ggToolsMenu.className = 'gg-tools-menu'; // Dropdown menu styling

        // Add menu items (Simple Send, Recover Input)
        const simpleSendMenuItem = document.createElement('a');
        simpleSendMenuItem.href = '#';
        simpleSendMenuItem.className = 'interactable'; // Use interactable class
        simpleSendMenuItem.innerHTML = '<i class="fa-solid fa-paper-plane fa-fw"></i><span data-i18n="Simple Send">Simple Send</span>'; // Add icon + span
        simpleSendMenuItem.title = "Sends the current input directly to the Chat without triggering a response from the Chatbot.";
        simpleSendMenuItem.addEventListener('click', (event) => {
            simpleSend();
            ggToolsMenu.classList.remove('shown');
            event.stopPropagation();
        });

        const recoverInputMenuItem = document.createElement('a');
        recoverInputMenuItem.href = '#';
        recoverInputMenuItem.className = 'interactable'; // Use interactable class
        recoverInputMenuItem.innerHTML = '<i class="fa-solid fa-arrow-rotate-left fa-fw"></i><span data-i18n="Recover Input">Recover Input</span>'; // Add icon + span
        recoverInputMenuItem.title = "Restores your previously typed input if it was accidentally cleared or overwritten.";
        recoverInputMenuItem.addEventListener('click', (event) => {
            recoverInput();
            ggToolsMenu.classList.remove('shown');
            event.stopPropagation();
        });

        // 4. Clear Input
        const clearInputMenuItem = document.createElement('a');
        clearInputMenuItem.href = '#';
        clearInputMenuItem.className = 'interactable';
        clearInputMenuItem.innerHTML = '<i class="fa-solid fa-trash fa-fw"></i><span data-i18n="Clear Input">Clear Input</span>';
        clearInputMenuItem.addEventListener('click', async (event) => {
            const clearInput = await import('./scripts/tools/clearInput.js');
            await clearInput.default();
            ggToolsMenu.classList.remove('shown');
            event.stopPropagation();
        });

        // Add Undo Last Addition menu item
        const undoMenuItem = document.createElement('a');
        undoMenuItem.href = '#';
        undoMenuItem.className = 'interactable';
        undoMenuItem.innerHTML = '<i class="fa-solid fa-rotate-left fa-fw"></i><span data-i18n="Undo Last Addition">Undo Last Addition</span>';
        undoMenuItem.title = 'Removes the last segment added by a guided continue action.';
        undoMenuItem.addEventListener('click', (event) => {
            if (window.GuidedGenerations && typeof window.GuidedGenerations.undoLastGuidedAddition === 'function') {
                window.GuidedGenerations.undoLastGuidedAddition();
            }
            ggToolsMenu.classList.remove('shown');
            event.stopPropagation();
        });

        // Add Revert to Original Message menu item
        const revertMenuItem = document.createElement('a');
        revertMenuItem.href = '#';
        revertMenuItem.className = 'interactable';
        revertMenuItem.innerHTML = '<i class="fa-solid fa-history fa-fw"></i><span data-i18n="Revert to Original">Revert to Original</span>';
        revertMenuItem.title = 'Restores the message to its state before any guided continues were applied.';
        revertMenuItem.addEventListener('click', (event) => {
            if (window.GuidedGenerations && typeof window.GuidedGenerations.revertToOriginalGuidedContinue === 'function') {
                window.GuidedGenerations.revertToOriginalGuidedContinue();
            }
            ggToolsMenu.classList.remove('shown');
            event.stopPropagation();
        });

        // Add original items first
        ggToolsMenu.appendChild(simpleSendMenuItem);
        ggToolsMenu.appendChild(recoverInputMenuItem);
        
        // Add a separator
        const separator = document.createElement('hr');
        separator.className = 'pg-separator';
        ggToolsMenu.appendChild(separator);

        ggToolsMenu.appendChild(undoMenuItem);
        ggToolsMenu.appendChild(revertMenuItem);
        // Add a separator
        const separator2 = document.createElement('hr');
        separator2.className = 'pg-separator';
        ggToolsMenu.appendChild(separator2);
        
        // Add Help menu item
        const helpMenuItem = document.createElement('a');
        helpMenuItem.href = '#';
        helpMenuItem.className = 'interactable';
        helpMenuItem.innerHTML = '<i class="fa-solid fa-question-circle fa-fw"></i><span data-i18n="Help">Help</span>';
        helpMenuItem.title = 'Opens the extension wiki for documentation and help.';
        helpMenuItem.addEventListener('click', (event) => {
            // Open the GitHub wiki in a new tab/window
            const wikiUrl = 'https://github.com/Samueras/GuidedGenerations-Extension/wiki';
            window.open(wikiUrl, '_blank');
            ggToolsMenu.classList.remove('shown');
            event.stopPropagation();
        });

        // Add new items after the separator
        ggToolsMenu.appendChild(clearInputMenuItem);
        ggToolsMenu.appendChild(helpMenuItem);


        // Append the menu itself to the body, not the button
        document.body.appendChild(ggToolsMenu);

        // Event Handlers for Menu Toggle and Close
        ggMenuButton.addEventListener('click', (event) => {

            // --- Measure Height Correctly ---
            // Temporarily show the menu off-screen to measure its height
            ggToolsMenu.style.visibility = 'hidden'; 
            ggToolsMenu.style.display = 'block'; // Or the display type it uses when shown
            const menuHeight = ggToolsMenu.offsetHeight; 
            ggToolsMenu.style.display = ''; // Reset display before final positioning
            ggToolsMenu.style.visibility = ''; // Reset visibility
            // ---------------------------------

            // Calculate position before showing
            const buttonRect = ggMenuButton.getBoundingClientRect();
            const gap = 5; // Add a 5px gap above the button

            // Calculate Y so the *bottom* of the menu is 'gap' pixels above the button's top
            const targetMenuBottomY = buttonRect.top - gap + window.scrollY;
            const targetMenuTopY = targetMenuBottomY - menuHeight; // This is the final top coordinate
            const targetMenuLeftX = buttonRect.left + window.scrollX;

            // Apply top/left instead of transform
            ggToolsMenu.style.top = `${targetMenuTopY}px`;
            ggToolsMenu.style.left = `${targetMenuLeftX}px`;

            ggToolsMenu.classList.toggle('shown');
            event.stopPropagation();
        });

        document.addEventListener('click', (event) => {
            if (ggToolsMenu.classList.contains('shown') && !ggMenuButton.contains(event.target)) {
                ggToolsMenu.classList.remove('shown');
            }
        });
    } 
    // Add menu button to the menu buttons container
    menuButtonsContainer.appendChild(ggMenuButton);


    // --- Create Action Buttons --- 
    // Helper function to create buttons
    const createActionButton = (id, title, iconClass, actionFunc) => {
        const button = document.createElement('div');
        button.id = id;
        button.className = 'gg-action-button'; // Base class
        
        // Split the icon class string by spaces and add each class separately
        if (iconClass) {
            const iconClasses = iconClass.split(' ');
            iconClasses.forEach(cls => {
                if (cls) button.classList.add(cls);
            });
        }
        
        button.classList.add('interactable'); // Add interactable class
        button.title = title;
        
        button.addEventListener('click', (event) => {
            actionFunc(event);
        });
        
        return button;
    };
    
    // Create an array to store all buttons that will go in the regular buttons container
    // We'll add the buttons in the desired order and then add them to the container
    const regularButtons = [];
    
    // Add individual tool buttons first (left side)
    
    // Simple Send button
    if (settings.showSimpleSendButton) {
        const simpleSendButton = createActionButton('gg_simple_send_button', 'Simple Send', 'fa-solid fa-paper-plane', simpleSend);
        regularButtons.push(simpleSendButton);
    }
    
    // Recover Input button
    if (settings.showRecoverInputButton) {
        const recoverInputButton = createActionButton('gg_recover_input_button', 'Recover Input', 'fa-solid fa-arrow-rotate-left', recoverInput);
        regularButtons.push(recoverInputButton);
    }
    
    // Clear Input button
    if (settings.showClearInputButton) {
        const clearInputButton = createActionButton('gg_clear_input_button', 'Clear Input', 'fa-solid fa-trash', async () => {
            const clearInput = await import('./scripts/tools/clearInput.js');
            await clearInput.default();
        });
        regularButtons.push(clearInputButton);
    }
    
    // Add standard buttons after tool buttons (right side)
    
    // Add impersonate buttons
    if (settings.showImpersonate1stPerson) {
        const btn1 = createActionButton('gg_impersonate_button', 'Guided Impersonate (1st Person)', 'fa-solid fa-user', guidedImpersonate);
        regularButtons.push(btn1);
    }
    
    if (settings.showImpersonate2ndPerson) {
        const btn2 = createActionButton('gg_impersonate_button_2nd', 'Guided Impersonate (2nd Person)', 'fa-solid fa-user-group', guidedImpersonate2nd);
        regularButtons.push(btn2);
    }
    
    if (settings.showImpersonate3rdPerson) {
        const btn3 = createActionButton('gg_impersonate_button_3rd', 'Guided Impersonate (3rd Person)', 'fa-solid fa-users', guidedImpersonate3rd);
        regularButtons.push(btn3);
        // [Fork addition] Quick swap arrow right after the Impersonate 3rd button
        if (settings.showQuickSwapButton) {
            const quickSwapButton = createActionButton('gg_quickswap_button', getQuickSwapTitle(), 'fa-solid fa-caret-down', (event) => {
                event.stopPropagation();
                toggleQuickSwapMenu(quickSwapButton);
            });
            quickSwapButton.classList.add('gg-quickswap-button');
            regularButtons.push(quickSwapButton);
        }
    }

    // Add Guided Swipe Button
    if (settings.showGuidedSwipe) {
        const guidedSwipeButton = createActionButton('gg_swipe_button', 'Guided Swipe', 'fa-solid fa-forward', guidedSwipe);
        regularButtons.push(guidedSwipeButton);
    }

    // Add Guided Response Button
    if (settings.showGuidedResponse) {
        const guidedResponseButton = createActionButton('gg_response_button', 'Guided Response', 'fa-solid fa-dog', guidedResponse);
        regularButtons.push(guidedResponseButton);
    }

    // Add Guided Continue Button
    if (settings.showGuidedContinue) {
        const guidedContinueButton = createActionButton('gg_continue_button', 'Guided Continue', 'fa-solid fa-arrow-right', guidedContinue);
        regularButtons.push(guidedContinueButton);
    }
    
    // Add Undo Last Addition button
    if (settings.showUndoButton) {
        const undoButton = createActionButton('gg_undo_button', 'Undo Last Addition', 'fa-solid fa-rotate-left', undoLastGuidedAddition);
        regularButtons.push(undoButton);
    }
    
    // Add Revert to Original button
    if (settings.showRevertButton) {
        const revertButton = createActionButton('gg_revert_button', 'Revert to Original', 'fa-solid fa-history', revertToOriginalGuidedContinue);
        regularButtons.push(revertButton);
    }
    
    // Append all buttons to the container in the correct order
    regularButtons.forEach(button => {
        actionButtonsContainer.appendChild(button);
    });

    integrateQRBar(); // Ensure QR bar is correctly placed after UI update
}

// Function to integrate QR Bar from other extensions into our container
function integrateQRBar() {
    const qrBar = document.getElementById('qr--bar');
    const qrContainer = document.getElementById('gg-qr-container');
    const sendForm = document.getElementById('send_form'); // Common parent for QR bar

    if (!qrBar || !qrContainer) {
        // QR Bar or our container doesn't exist yet, will keep checking or log error
        if (!qrBar) return false; // Keep polling if QR bar not found
        if (!qrContainer) {
            debugWarn(`${extensionName}: QR container (gg-qr-container) not found. This shouldn't happen.`);
            return false;
        }
    }

    const currentSettings = extension_settings[extensionName];
    if (!currentSettings) {
        debugWarn(`${extensionName}: Extension settings not found.`);
        return false; // Cannot determine integration preference
    }

    if (currentSettings.integrateQrBar) {
        // Setting wants QR bar IN our container
        if (qrBar.parentElement !== qrContainer) {
            try {
                qrContainer.appendChild(qrBar);
            } catch (error) {
                console.error(`${extensionName}: Error moving QR Bar into gg-qr-container:`, error);
                return false;
            }
        }
        // Else: it's already in our container, do nothing
    } else {
        // Setting wants QR bar OUT of our container
        if (qrBar.parentElement === qrContainer) {
            if (sendForm) {
                try {
                    // Attempt to move it back to a common parent like send_form
                    // This might not be its exact original parent, but a sensible default
                    sendForm.appendChild(qrBar); 
                } catch (error) {
                    console.error(`${extensionName}: Error moving QR Bar out of gg-qr-container:`, error);
                    // Fallback: if send_form append fails, at least remove from our container if possible
                    // though this might leave it orphaned if not handled carefully.
                    // For now, we'll rely on appendChild to handle reparenting.
                    return false;
                }
            } else {
                debugWarn(`${extensionName}: Could not find 'send_form' to move QR bar back.`);
                // If send_form doesn't exist, we can't reliably move it back. 
                // Leaving it in qrContainer might be the lesser evil than orphaning it.
                // Or, we could try qrContainer.removeChild(qrBar) but this needs a defined destination.
            }
        }
        // Else: it's not in our container, do nothing (it's already where it should be according to this setting)
    }
    return true; // Indicates an attempt was made or state is correct
}

// Setup a polling mechanism to integrate QR Bar when it appears
function startQRBarIntegration() {
    // Try to integrate immediately
    let integrated = integrateQRBar();
    
    // If not successful, set up a polling mechanism
    if (!integrated) {
        const integrationInterval = setInterval(() => {
            integrated = integrateQRBar();
            if (integrated) {
                clearInterval(integrationInterval);
            }
        }, 1000); // Check every second
        
        // Stop checking after 30 seconds if not found
        setTimeout(() => {
            if (!integrated) {
                clearInterval(integrationInterval);
            }
        }, 30000);
    }
}

// Set up a more aggressive and robust mutation observer to detect when the QR bar appears
function setupQRMutationObserver() {
    // Create a timer that will periodically try to integrate the QR bar
    const integrationTimer = setInterval(() => {
        const integrated = integrateQRBar();
        // Stop the timer after 30 seconds regardless to avoid ongoing polling
        setTimeout(() => {
            clearInterval(integrationTimer);
        }, 30000);
    }, 1000); // Try every second
    
    // Set up a document-wide mutation observer to catch the QR bar whenever it appears
    setTimeout(() => {
        // Watch the entire document for changes
        const observer = new MutationObserver((mutations) => {
            // Check if any of the mutations involve the qr--bar being added
            const shouldTryIntegrate = mutations.some(mutation => {
                // Check added nodes
                if (mutation.addedNodes.length) {
                    return Array.from(mutation.addedNodes).some(node => {
                        if (node.id === 'qr--bar') return true;
                        if (node.querySelector && node.querySelector('#qr--bar')) return true;
                        return false;
                    });
                }
                return false;
            });
            
            if (shouldTryIntegrate) {
                integrateQRBar();
            }
        });
        
        // Observe the whole document with a focus on childList and subtree
        observer.observe(document.body, { 
            childList: true, 
            subtree: true 
        });
    }, 1000); // Start observing after a short delay to ensure main UI is loaded
}

// Initial setup function
async function setup() {
    // Load extension settings
    loadSettings();
    
    // Initial UI update - executes after settings are verified loaded
    updateExtensionButtons(); // Initial button creation/update
    // Start the QR Bar integration
    startQRBarIntegration();
    // Setup mutation observer
    setupQRMutationObserver();
    // Initialize listeners for guided continue functionality
    initGuidedContinueListeners();
}

// Run setup after page load
$(document).ready(async function () {
    const context = getContext(); // Get the context here

    // Clear debug messages on page refresh to prevent memory buildup
    clearDebugMessages();

    setup(); // Initial setup of settings, UI elements etc.

    // Settings Panel Setup (runs with delay to allow main UI to render)
    setTimeout(() => {
        loadSettingsPanel(context); // Pass context
    }, 1000);

    // Initialize other scripts that need context or should run on ready

    // Also set up a mutation observer to detect when the QR bar might be added/removed
    const observer = new MutationObserver(() => {
        integrateQRBar();
    });
    
    // Start observing after a delay to ensure main UI is loaded
    setTimeout(() => {
        const sendForm = document.getElementById('send_form');
        if (sendForm) {
            observer.observe(sendForm, { childList: true, subtree: true });
        }
    }, 2000);

    // Delayed check for QR bar integration
    setTimeout(() => {
        const sendForm = document.getElementById('send_form');
        if (sendForm && !document.getElementById('gg-qr-container')) {
            integrateQRBar(sendForm);
        }
        // Fallback if send_form is not immediately available
        else if (!sendForm) {
            const qrObserver = new MutationObserver((mutationsList, obs) => { // Renamed observer to avoid conflict
                const sendFormElement = document.getElementById('send_form'); // Renamed variable
                if (sendFormElement) {
                    if (!document.getElementById('gg-qr-container')) {
                        integrateQRBar(sendFormElement);
                    }
                    obs.disconnect(); // Stop observing once found and integrated
                }
            });
            qrObserver.observe(document.body, { childList: true, subtree: true });
        }
    }, 2000);

    // Check extension version and notify if updated
    checkVersionAndNotify();
}); // END OF $(document).ready()

// Export settings helpers for settingsPanel.js import
export { loadSettings, updateSettingsUI, addSettingsEventListeners };

// Function to check version and show notification popup
async function checkVersionAndNotify() {
    if (!extension_settings[extensionName]) {
        console.warn(`${extensionName}: Extension settings not found, skipping version check.`);
        return;
    }

    const currentVersionInSettings = extension_settings[extensionName].LastPatchNoteVersion;
    const defaultVersion = defaultSettings.LastPatchNoteVersion;

    // If version in settings is undefined, null, empty, or older than default
    if (!currentVersionInSettings || currentVersionInSettings < defaultVersion) {
        const popupTitle = `${extensionName} v${defaultVersion} Updated`;
        const messageContent = `This version reworks how Presets and Profiles are used.\n\n` +
            `The extension no longer globally switches your active profile/preset while a guide runs. Instead each guide or tool builds its own request from the profile/preset you select for it, using your current connection as the baseline.\n\n` +
            `A new built-in "GG Internal Helper Preset" is now the default for Clothes, State, Thinking, Situational, Rules, Custom, Custom Auto, Corrections, Separated Thinking, Spellchecker, and the Stat Tracker calls. It keeps your current model and context settings but uses a focused helper prompt layout with its own Max Response Tokens. You can change it back to "None" per guide if you prefer.\n\n` +
            `Tip: use the "Set Defaults" button in the Preset Usage section to quickly (re-)apply these recommended defaults.\n\n` +
            `Two smaller additions worth noting: prompts can now be edited externally via prompts.json (see the Guide Prompt Overrides section), and there is a new "Separated Thinking" tool that corrects the shown AI message using the full chat for context.\n\n` +
            `Note on prompts.json: by default the extension now reads prompts from prompts.json. Each prompt has a "Use prompts.json" checkbox. If you have custom prompts that you want to keep using, uncheck that box for those prompts — otherwise they will be replaced by the prompts.json defaults.`;

        const userAcknowledged = await showVersionNotification(popupTitle, messageContent);

        if (userAcknowledged) {
            extension_settings[extensionName].LastPatchNoteVersion = defaultVersion;
            await saveSettingsDebounced();
        } else {
        }
    }
}

// Expose functions to the global scope for buttons or STScripts
window.GuidedGenerations = {
    simpleSend,
    guidedSwipe,
    guidedContinue,
    undoLastGuidedAddition, // Expose new function
    revertToOriginalGuidedContinue, // Expose new function
    guidedResponse,
};

/**
 * Debug function for the profile system
 */
export async function debugProfileSystem() {
    const statusElement = document.getElementById('profileDebugStatus');
    if (!statusElement) {
        console.error(`[${extensionName}] Debug status element not found`);
        return;
    }

    try {
        statusElement.textContent = 'Testing profile system...';
        
        // Test getCurrentProfile
        const currentProfile = await getCurrentProfile();
        console.log(`[${extensionName}] Current Profile:`, currentProfile);
        
        // Test getProfileList
        const profileList = await getProfileList();
        console.log(`[${extensionName}] Profile List:`, profileList);
        
        if (Array.isArray(profileList) && profileList.length > 0) {
            statusElement.textContent = `✓ Found ${profileList.length} profiles. Current: ${currentProfile || 'None'}`;
            statusElement.style.color = 'green';
        } else {
            statusElement.textContent = `⚠ No profiles found. Current: ${currentProfile || 'None'}`;
            statusElement.style.color = 'orange';
        }
        
        // Refresh the profile dropdowns
        await updateSettingsUI();
        
    } catch (error) {
        console.error(`[${extensionName}] Error in debugProfileSystem:`, error);
        statusElement.textContent = `✗ Error: ${error.message}`;
        statusElement.style.color = 'red';
    }
}

/**
 * Populates a preset dropdown with the current profile's presets
 * @param {HTMLElement} presetDropdown - The preset dropdown element to populate
 */
async function populatePresetDropdown(presetDropdown) {
    try {
        // Get the guide name from the dropdown ID
        const guideName = presetDropdown.id.replace('preset', '');
        const profileFieldName = `profile${guideName}`;
        
        // Check if a profile is already selected for this guide
        const selectedProfile = extension_settings[extensionName]?.[profileFieldName];
        
        if (selectedProfile && selectedProfile.trim() !== '') {
            debugLog(`[${extensionName}] Profile "${selectedProfile}" already selected for ${guideName}, using its presets`);
            
            // Get the API type for the selected profile
            const { getProfileApiType, getPresetsForApiType } = await import('./scripts/persistentGuides/guideExports.js');
            const apiType = await getProfileApiType(selectedProfile);
            
            if (apiType) {
                // Get presets for this profile's API type
                const presetList = await getPresetsForApiType(apiType);
                if (presetList) {
                    await populatePresetDropdownWithList(presetDropdown, presetList);
                    return;
                }
            }
            
            debugLog(`[${extensionName}] Failed to get presets for selected profile "${selectedProfile}", falling back to current profile`);
        }
        
        // Fallback: use current profile's presets
        debugLog(`[${extensionName}] Using current profile's presets for ${guideName}`);
        const context = getContext();
        const presetManager = context?.getPresetManager?.();
        
        if (presetManager) {
            const presetList = presetManager.getPresetList();
            await populatePresetDropdownWithList(presetDropdown, presetList);
        } else {
            debugLog(`[${extensionName}] No preset manager available for current profile`);
        }
    } catch (error) {
        console.error(`[${extensionName}] Error populating preset dropdown:`, error);
    }
}

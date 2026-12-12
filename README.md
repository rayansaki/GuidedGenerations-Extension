# Guided Generations (Rayan's trimmed fork)

A personal, trimmed fork of [Samueras' Guided Generations](https://github.com/Samueras/GuidedGenerations-Extension) for SillyTavern. It is not meant to be synced with the original any more.

## What's in it

- **Guided Impersonate** (1st, 2nd and 3rd person), with its own connection profile and preset per action.
- **Impersonate 3rd quick swap:** up to 5 saved profile + preset combinations, picked from the arrow next to the Impersonate (3rd Person) button.
- **Update preset from GitHub:** replaces a chat completion preset with the version from a (private) GitHub repo, without changing your active preset.
- **Guided Response, Guided Swipe and Guided Continue** (with Undo and Revert).
- **Simple Send, Recover Input and Clear Input.**

## Changes from the original

- Lorebooks are sent and hidden messages are left out when an action uses its own profile or preset.
- Presets are remembered by name, so they no longer disappear or point at the wrong preset after presets are added, updated or deleted.
- Changing an action's profile keeps its preset when the new profile can use it.
- Removed: persistent guides (Situational, Thinking, Clothes, State, Rules, Custom, Custom Auto, Fun), the stat tracker, Corrections, Spellchecker, Edit Intros, Separated Thinking, auto-triggers and the GG Internal Helper Preset.

Licensed under the original project's licence (see `LICENSE`).

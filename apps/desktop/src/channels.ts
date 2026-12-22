/**
 * File: apps/desktop/src/channels.ts
 * Purpose: Names of the IPC channels between the main process and the preload script. Kept in
 *          their own file so the preload bundle does not include main-process code.
 * Used by: src/hotkeys.ts and src/screenshot.ts (main process), src/preload.ts
 * Depends on: nothing
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.3 (hotkeys.ts, preload.ts);
 *               day-04-answers.md Stage 8
 */

/** The page turns the global shortcuts on or off (invoke; answers with the statuses). */
export const SET_HOTKEYS_CHANNEL = 'kite:set-hotkeys';

/** The shell tells the page a global shortcut was pressed (send; carries the action). */
export const HOTKEY_CHANNEL = 'kite:hotkey';

/** The page asks for a screenshot (invoke; answers with a DesktopScreenshot). */
export const CAPTURE_SCREENSHOT_CHANNEL = 'kite:capture-screenshot';

/** The page opens the compact live window (invoke; carries the session id). */
export const OPEN_COMPACT_CHANNEL = 'kite:open-compact';

/** The page closes the compact live window (invoke). */
export const CLOSE_COMPACT_CHANNEL = 'kite:close-compact';

/** The page changes screen-share protection (invoke; carries a boolean, answers the state). */
export const SET_PROTECTION_CHANNEL = 'kite:set-protection';

/** The page reads screen-share protection (invoke; answers the state). */
export const GET_PROTECTION_CHANNEL = 'kite:get-protection';

/** Settings asks which global shortcuts another app already uses (invoke; answers statuses). */
export const CHECK_HOTKEYS_CHANNEL = 'kite:check-hotkeys';

/** The overlay sets its window's opacity (invoke; carries a number, kept to a readable range). */
export const OVERLAY_OPACITY_CHANNEL = 'kite:overlay-opacity';

/** The overlay collapses to its controls bar, or opens again (invoke; carries a boolean). */
export const OVERLAY_COLLAPSE_CHANNEL = 'kite:overlay-collapse';

/** v1.0.2 (ADR-0035): put the overlay at a preset place and remember it (invoke; an OverlayPreset). */
export const OVERLAY_PLACE_CHANNEL = 'kite:overlay-place';

/** v1.0.2: read the remembered overlay preset (invoke; answers an OverlayPreset). */
export const OVERLAY_PRESET_CHANNEL = 'kite:overlay-preset';

/** v1.0.2: one step of a page-driven overlay resize (invoke; an OverlayResizeStep). */
export const OVERLAY_RESIZE_CHANNEL = 'kite:overlay-resize';

/** v1.0.2: switch the overlay between full, collapsed and the script bar (invoke; an OverlayMode). */
export const OVERLAY_MODE_CHANNEL = 'kite:overlay-mode';

/** The live page minimises the main window when a call starts in the overlay (invoke). */
export const MINIMIZE_MAIN_CHANNEL = 'kite:minimize-main';

/** v1.0.4: the live page brings the full call window forward and hides the overlay (invoke). */
export const SHOW_CALL_WINDOW_CHANNEL = 'kite:show-call-window';

/** v1.1.0: open a Kite page in a normal window (invoke; a path). See KiteDesktopApi. */
export const OPEN_PAGES_CHANNEL = 'kite:open-pages';

/** v1.1.0: minimise or close the sender's own window (invoke; a WindowControlAction). */
export const WINDOW_CONTROL_CHANNEL = 'kite:window-control';

/** v1.1.0: which of the overlay's panels are open (invoke; an OverlayLayout). */
export const OVERLAY_LAYOUT_CHANNEL = 'kite:overlay-layout';

/** v1.1.0: the snap zone under the pointer during a drag (send; an OverlayPreset, or null). */
export const SNAP_ZONE_CHANNEL = 'kite:snap-zone';

/**
 * v1.3.0 (ADR-0052): the one-time sign-in code a paramountai:// link brought, given once to the home
 * panel's link page (invoke; no arguments, answers the code or null). Replaces 1.2.0's session file
 * channels (kite:handoff-pick, kite:handoff-delete), which are gone.
 */
export const LINK_CODE_CHANNEL = 'kite:link-code';

/**
 * v1.3.0 (ADR-0055): opens the main window on a session's live page, minimised, for a call started from
 * the home panel's Connect card (invoke; a session id, checked to be a UUID).
 */
export const OPEN_CALL_WINDOW_CHANNEL = 'kite:open-call-window';

/**
 * ADR-0160 (Windows 1.7.9, Mac 1.8.5): opens the call window on a session's live page ahead of Connect, unseen
 * (invoke; a session id, checked to be a UUID).
 */
export const PREPARE_CALL_WINDOW_CHANNEL = 'kite:prepare-call-window';

/** ADR-0160: closes a call window opened ahead (invoke; no argument). */
export const RELEASE_CALL_WINDOW_CHANNEL = 'kite:release-call-window';

/**
 * v1.3.0 (ADR-0055): the overlay's page lets clicks pass through its transparent gaps, or takes them again
 * (invoke; a boolean). Only the overlay window's own page.
 */
export const OVERLAY_CLICK_THROUGH_CHANNEL = 'kite:overlay-click-through';

/**
 * v1.3.2: the overlay's page gives the keyboard back to the app that had it, after a click on a panel
 * control (invoke; no argument). Only the overlay window's own page, and only while it has focus.
 */
export const OVERLAY_RELEASE_FOCUS_CHANNEL = 'kite:overlay-release-focus';

/**
 * v1.3.0 (ADR-0056): the open overlay's position (invoke; no argument reads it, an OverlayPreset puts the
 * overlay there at its current size; answers the position or null).
 */
export const OVERLAY_POSITION_CHANNEL = 'kite:overlay-position';

/** v1.3.0 (ADR-0056): the overlay's position changed (send, to the overlay's page; an OverlayPreset). */
export const OVERLAY_POSITION_EVENT = 'kite:overlay-position-changed';

/** v1.3.0 (ADR-0055): the home panel asks for its size (invoke; { width, height } in DIPs). */
export const SIZE_PANEL_CHANNEL = 'kite:size-panel';

/** The page says whether a live call is going on (send; a boolean). Updates wait for it. */
export const CALL_ACTIVE_CHANNEL = 'kite:call-active';
/** Renderer diagnostic event for the codes-only shell log. */
export const SHELL_LOG_CHANNEL = 'kite:shell-log';

/** v1.0.1 (ADR-0034): the accurate-transcription engine's state (invoke; returns AccurateStatus). */
export const ACCURATE_STATUS_CHANNEL = 'kite:accurate-status';

/** v1.0.1: start or resume the model download (invoke; returns AccurateStatus at once). */
export const ACCURATE_DOWNLOAD_CHANNEL = 'kite:accurate-download';
/** v1.0.1: pause the accurate model download without deleting partial files. */
export const ACCURATE_CANCEL_CHANNEL = 'kite:accurate-cancel';

/** v1.0.1: delete the downloaded model (invoke; returns AccurateStatus). */
export const ACCURATE_REMOVE_CHANNEL = 'kite:accurate-remove';

/** v1.0.1: transcribe one utterance (invoke; carries a Float32Array, returns AccurateResult). */
export const ACCURATE_TRANSCRIBE_CHANNEL = 'kite:accurate-transcribe';

/** v1.2.0 (spec S13): moves the overlay by a distance (dragging the icon). */
export const OVERLAY_MOVE_CHANNEL = 'kite:overlay-move';

/** v1.2.0 (spec S14): holds or releases the chat bar's screenshot shortcut. */
export const CHAT_HOTKEY_CHANNEL = 'kite:chat-hotkey';

/** 1.6.4 (ADR-0082): holds or releases Escape while a voice question listens. */
export const VOICE_CANCEL_HOTKEY_CHANNEL = 'kite:voice-cancel-hotkey';

/** 1.7.11 / Mac 1.8.7 (ADR-0166): holds or releases the Transcript key in a call with Compass. */
export const TRANSCRIPT_HOTKEY_CHANNEL = 'kite:transcript-hotkey';
/** Phase 2: holds or releases the manual Compass shortcut. */
export const COMPASS_HOTKEY_CHANNEL = 'kite:compass-hotkey';
/**
 * ADR-0201: the overlay's page asks for the Compass quick-question keys (invoke; a boolean, answers true, false or
 * null).
 */
export const COMPASS_QUICK_KEYS_CHANNEL = 'kite:compass-quick-keys';
/** ADR-0201: a quick-question key was pressed (main → the overlay's page; the question's number, 1 to 5). */
export const COMPASS_QUICK_CHANNEL = 'kite:compass-quick';
/**
 * ADR-0203: the overlay is being resized by the system's own top or bottom border (main → the overlay's page): resize
 * steps (OverlayResizeStep, 'n' or 's', the distance in DIPs since it started), so the open panel follows the window.
 */
export const OVERLAY_EDGE_DRAG_CHANNEL = 'kite:overlay-edge-drag';

/** 1.5.0 (ADR-0068): open a recording's files (invoke; a RecordingOpenRequest, answers RecordingOpenResult). */
export const RECORDING_OPEN_CHANNEL = 'kite:recording-open';

/** 1.5.0: append one piece to a recording (invoke; id, track, bytes; answers RecordingWriteResult). */
export const RECORDING_WRITE_CHANNEL = 'kite:recording-write';

/** 1.5.0: close and finalise a recording (invoke; an id; answers RecordingCloseResult). */
export const RECORDING_CLOSE_CHANNEL = 'kite:recording-close';

/** 1.5.0: the recordings on this computer (invoke; answers LocalRecording[]). */
export const RECORDING_LIST_CHANNEL = 'kite:recording-list';

/** 1.5.0: open the player window on a recording (invoke; an id; answers a boolean). */
export const RECORDING_PLAY_CHANNEL = 'kite:recording-play';

/** 1.5.0: Save as… a copy of a recording (invoke; an id; answers RecordingSaveResult). */
export const RECORDING_SAVE_AS_CHANNEL = 'kite:recording-save-as';

/** 1.5.0: show a recording in the file manager (invoke; an id; answers a boolean). */
export const RECORDING_SHOW_CHANNEL = 'kite:recording-show';

/** 1.5.0: move a recording to the Recycle Bin (invoke; an id; answers a boolean). */
export const RECORDING_DELETE_CHANNEL = 'kite:recording-delete';

/** 1.5.0: the displays a screen recording can capture (invoke; answers RecordingDisplay[]). */
export const LIST_DISPLAYS_CHANNEL = 'kite:list-displays';

/** 1.5.0: the display the next screen recording captures (invoke; a display id or null). */
export const RECORDING_DISPLAY_CHANNEL = 'kite:recording-display';

/** 1.5.0: this computer's id and name for recordings (invoke; answers DeviceIdentity). */
export const DEVICE_IDENTITY_CHANNEL = 'kite:device-identity';

/** 1.5.0: rename this computer for recordings (invoke; a string; answers DeviceIdentity). */
export const RENAME_DEVICE_CHANNEL = 'kite:rename-device';

/** 1.6.0 (ADR-0072): upload a recording file to Google Drive (invoke; a DriveUploadRequest). */
export const DRIVE_UPLOAD_CHANNEL = 'kite:drive-upload';

/** 1.6.2 (ADR-0074): one recording file's size (invoke; { recordingId, track }; a number or null). */
export const DRIVE_FILE_SIZE_CHANNEL = 'kite:drive-file-size';

/** 1.6.0: a Drive upload's progress, to the page that started it (send; a DriveUploadProgress). */
export const DRIVE_PROGRESS_EVENT = 'kite:drive-progress';

/** 1.6.0: show the native "saved to Google Drive" notification (invoke; a DesktopNotice). */
export const SHOW_NOTICE_CHANNEL = 'kite:show-notice';

/** 1.7.2 (ADR-0106): the page's Drive queue report, for the background upload on exit (send; a DriveQueueReport). */
export const DRIVE_QUEUE_CHANNEL = 'kite:drive-queue';

/** 1.8.0 (ADR-0111): the macOS Microphone and Screen Recording permission states (invoke; a MacPermissionState or null). */
export const MAC_PERMISSIONS_CHANNEL = 'kite:mac-permissions';

/** 1.8.0 (ADR-0111): ask macOS for one permission (invoke; 'microphone' or 'screen'; the states afterwards). */
export const MAC_PERMISSION_REQUEST_CHANNEL = 'kite:mac-permission-request';

/** 1.8.0 (ADR-0111): open System Settings at one permission's page (invoke; 'microphone' or 'screen'). */
export const MAC_PRIVACY_SETTINGS_CHANNEL = 'kite:mac-privacy-settings';

/** 1.8.0 (ADR-0111): quit and reopen the app, through the usual exit (invoke; nothing). */
export const RELAUNCH_CHANNEL = 'kite:relaunch';

/** ADR-0186: the updater's state for the page's update notice (invoke; answers DesktopUpdateState). */
export const UPDATE_STATE_CHANNEL = 'kite:update-state';

/** ADR-0186: a new updater state, to every Kite page (send; a DesktopUpdateState). */
export const UPDATE_STATE_EVENT = 'kite:update-state-changed';

/** ADR-0186: check for a new version now, from the page (invoke; answers DesktopUpdateState). */
export const UPDATE_CHECK_CHANNEL = 'kite:update-check';

/** ADR-0186: install the downloaded update now (invoke; answers 'installing', 'waiting' or 'none'). */
export const UPDATE_RESTART_CHANNEL = 'kite:update-restart';

; File: apps/desktop/build/installer.nsh
; Purpose: Recreates a missing Start Menu shortcut (1.5.1, ADR-0069) and a missing Desktop shortcut (1.7.4),
;          and refreshes Windows' icon cache so a changed app icon shows (1.7.23, ADR-0183),
;          at every install and update.
;          Registers the paramountai:// link at install (v1.2.0, spec S9), so it works before the app's
;          first start. Kite's uninstall step (Day 6 Stage 3): removes that link and asks whether to keep
;          the user's local data (sessions, transcripts, answers and settings in %APPDATA%\Kite, the
;          folder src/main.ts pins). "No", and a silent uninstall (/S), remove it. The updater's cache
;          (%LOCALAPPDATA%\kite-updater) is always removed, so nothing of the app is left behind.
; Used by: electron-builder.yml (nsis.include)
; Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0028

!macro customInstall
  ; 1.5.1 (ADR-0069): the Start Menu shortcut, whenever it is missing. electron-builder's update path keeps
  ; an existing shortcut but never recreates one that has gone (its keep-shortcuts rule), so once lost it
  ; stayed lost and Windows search could not find the app (seen on 11 Nov 2026; checked on a Windows
  ; runner). This runs after electron-builder's own shortcut step, on fresh installs and updates alike.
  ${IfNot} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${EndIf}
  ; 1.7.4: the Desktop shortcut, the same way. electron-builder creates it on a fresh install
  ; (createDesktopShortcut: true) but on an update keeps only one that is still there, so an update from
  ; 1.7.3 or earlier (which had none) would never add it. Skipped when the installer was run with
  ; --no-desktop-shortcut (electron-builder's own switch, isNoDesktopShortcut).
  !ifndef DO_NOT_CREATE_DESKTOP_SHORTCUT
    ${IfNot} ${isNoDesktopShortcut}
    ${AndIfNot} ${FileExists} "$newDesktopLink"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      ; Tells Explorer the Desktop changed, so the icon shows without a refresh.
      System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
    ${EndIf}
  !endif
  ; ADR-0183 (Windows 1.7.23): an update keeps the existing Start Menu, Desktop and pinned shortcuts, and
  ; Explorer keeps showing the icon it cached for them, so after the logo changed (1.7.22) the old parrot
  ; stayed in Start and search. Tell Explorer the program and its shortcuts changed (SHCNE_UPDATEITEM,
  ; path), flush its icon list (SHCNE_ASSOCCHANGED, flush), and ask Windows' own icon-cache tool to
  ; refresh (ie4uinit -show; it ships with Windows 10 and 11 and runs hidden). Each step is best effort:
  ; none can fail the install.
  System::Call 'Shell32::SHChangeNotify(i 0x2000, i 0x5, w "$appExe", i 0)'
  ${If} ${FileExists} "$newStartMenuLink"
    System::Call 'Shell32::SHChangeNotify(i 0x2000, i 0x5, w "$newStartMenuLink", i 0)'
  ${EndIf}
  ${If} ${FileExists} "$newDesktopLink"
    System::Call 'Shell32::SHChangeNotify(i 0x2000, i 0x5, w "$newDesktopLink", i 0)'
  ${EndIf}
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0x1000, i 0, i 0)'
  ; $0 is kept for electron-builder's own steps after this macro.
  Push $0
  ; The 64-bit tool through Sysnative (the installer is a 32-bit program), else the copy in $SYSDIR.
  ${If} ${FileExists} "$WINDIR\Sysnative\ie4uinit.exe"
    nsExec::Exec '"$WINDIR\Sysnative\ie4uinit.exe" -show'
    Pop $0
  ${ElseIf} ${FileExists} "$SYSDIR\ie4uinit.exe"
    nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
    Pop $0
  ${EndIf}
  Pop $0
  WriteRegStr SHCTX "Software\Classes\paramountai" "" "URL:Paramount AI"
  WriteRegStr SHCTX "Software\Classes\paramountai" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\paramountai\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "Software\Classes\paramountai\shell\open\command" "" '"$appExe" "%1"'
!macroend

!macro customUnInstall
  ; During an update the old version is uninstalled first: never touch the data then.
  ${ifNot} ${isUpdated}
    DeleteRegKey SHCTX "Software\Classes\paramountai"
    ; The updater's download cache (a copy of the installer) is not user data: always remove it.
    ; The one cached file, then the folder if it is empty (a recursive delete here makes Windows
    ; Smart App Control block the build's installer stub; Day 6 Stage 3).
    Delete "$LOCALAPPDATA\kite-updater\installer.exe"
    RMDir "$LOCALAPPDATA\kite-updater"
    MessageBox MB_YESNO|MB_ICONQUESTION "Keep your Paramount AI data on this computer (sessions, transcripts and settings)?$\r$\n$\r$\nChoose No to remove everything." /SD IDNO IDYES kite_keep_data
      RMDir /r "$APPDATA\Kite"
    kite_keep_data:
  ${endIf}
!macroend

; MellodifAI for Windows: per-user installer (no administrator rights).
; Built by apps/windows/src/build.mjs, which passes VERSION, STAGE and OUTFILE.
; Layout and behaviour: docs/windows-app.md.
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "Sections.nsh"
!include "nsDialogs.nsh"

!ifndef VERSION
  !error "VERSION is required"
!endif
!ifndef STAGE
  !error "STAGE is required"
!endif
!ifndef OUTFILE
  !error "OUTFILE is required"
!endif

!define APP "MellodifAI"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MellodifAI"
!define APP_KEY "Software\MellodifAI"
!define NODE '"$INSTDIR\node\node.exe"'
!define LAUNCHER '"$INSTDIR\MellodifAI.exe"'
!define RUN '"$INSTDIR\app\apps\windows\src\run.mjs"'

Name "${APP}"
OutFile "${OUTFILE}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
InstallDir ""
InstallDirRegKey HKCU "${APP_KEY}" "InstallDir"
SpaceTexts none
ShowInstDetails show
; NSIS shares this progress label between installation and removal.
CompletedText "Operazione completata"
BrandingText "${APP} ${VERSION}"
VIProductVersion "1.0.0.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Installazione di ${APP}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "MellodifAI"

!define MUI_ICON "${STAGE}\mellodifai.ico"
!define MUI_UNICON "${STAGE}\mellodifai.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${STAGE}\wizard.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "Questo programma installa ${APP} ${VERSION} sul tuo PC.$\r$\n$\r$\nNon servono Docker né diritti di amministratore. La prima preparazione scarica e prepara i componenti (serve Internet, 5-35 minuti a seconda del PC e della connessione).$\r$\n$\r$\nI tuoi dati restano su questo PC, nella cartella che scegli."
!define MUI_DIRECTORYPAGE_TEXT_TOP "Scegli dove installare ${APP}. Qui verranno salvati anche canzoni, video e database. Per la prima installazione servono ${REQUIRED_GB} GB liberi, inclusa la riserva per il database. Per aggiornare si sottrae lo spazio già occupato."
!define MUI_FINISHPAGE_TITLE "${APP} è pronto"
!define MUI_FINISHPAGE_TEXT "${APP} si apre nella sua finestra. Le volte successive usa l'icona sul desktop o il menu Start.$\r$\n$\r$\nPer spegnerlo usa «Ferma MellodifAI» nel menu Start."

!insertmacro MUI_PAGE_WELCOME
!define MUI_DIRECTORYPAGE_VERIFYONLEAVE
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE DirectoryLeave
!insertmacro MUI_PAGE_DIRECTORY
Page custom EmailPage EmailLeave
!define MUI_COMPONENTSPAGE_TEXT_TOP "Scegli quali collegamenti creare oltre a ${APP}."
!define MUI_COMPONENTSPAGE_TEXT_COMPLIST "Componenti:"
!define MUI_COMPONENTSPAGE_TEXT_DESCRIPTION_INFO "L'app ${APP}, il suo motore e i componenti necessari. Puoi scegliere anche l'icona sul desktop e l'avvio automatico."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW ComponentsShow
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!define MUI_FINISHPAGE_RUN_FUNCTION RetrySetup
!define MUI_FINISHPAGE_RUN_TEXT "Riprova la preparazione"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
UninstPage custom un.DataPage un.DataLeave
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Italian"

Var Email
Var EmailField
Var Updating
Var BestDrive
Var BestFree
Var Failure
Var RemoveData
Var KeepDataRadio
Var DeleteDataRadio

Function ComponentsShow
  EnableWindow $mui.ComponentsPage.DescriptionText 1
FunctionEnd

Function ComponentsDescriptionEnable
  ${If} $0 == -1
    EnableWindow $mui.ComponentsPage.DescriptionText 1
  ${EndIf}
FunctionEnd

Function FinishShow
  ${If} $Failure != ""
    ${NSD_SetText} $mui.FinishPage.Title "Installazione incompleta"
    ${NSD_SetText} $mui.FinishPage.Text "$Failure"
    ${NSD_SetText} $mui.FinishPage.Run "Riprova la preparazione"
  ${Else}
    ShowWindow $mui.FinishPage.Run ${SW_HIDE}
  ${EndIf}
FunctionEnd

Function RetrySetup
  Exec '"$EXEPATH" "/EMAIL=$Email" /D=$INSTDIR'
FunctionEnd

; ---- choosing the folder ----

Function PickDrive
  ; $9 is a root such as "E:\". Keep the non-system fixed drive with the most free space.
  StrCpy $0 $9 2
  StrCpy $1 $WINDIR 2
  ${If} $0 != $1
    ${DriveSpace} $9 "/D=F /S=M" $2
    ${If} $2 > $BestFree
      StrCpy $BestFree $2
      StrCpy $BestDrive $0
    ${EndIf}
  ${EndIf}
  Push $0
FunctionEnd

Function .onInit
  ; InstallDirRegKey (an earlier install) or /D= has already set $INSTDIR otherwise.
  ${If} $INSTDIR == ""
    StrCpy $INSTDIR "$LOCALAPPDATA\MellodifAI"
    StrCpy $BestFree 0
    StrCpy $BestDrive ""
    ${GetDrives} "HDD" "PickDrive"
    ${If} $BestDrive != ""
      ; Not "MellodifAI": on E: that is the production root E:\mellodifai (names ignore case).
      StrCpy $INSTDIR "$BestDrive\MellodifAI-App"
    ${EndIf}
  ${EndIf}
  StrCpy $Updating "0"
  ${If} ${FileExists} "$INSTDIR\data\config\owner.json"
    StrCpy $Updating "1"
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/EMAIL=" $Email
FunctionEnd

; Sets $R0 to why $INSTDIR must not be used, or "" when it may (apps/windows/src/folder.mjs:
; junctions resolved, the production root refused in any letter case, and any folder with
; other files refused unless an earlier install of this app left it). Runs before anything
; is written there, with the bundled node from the installer's own temp folder.
Function CheckFolder
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  Push $9
  InitPluginsDir
  ${IfNot} ${FileExists} "$PLUGINSDIR\folder.mjs"
    SetOutPath "$PLUGINSDIR"
    File "${STAGE}\node\*.dll"
    File "/oname=$PLUGINSDIR\node.exe" "${STAGE}\node\node.exe"
    File "/oname=$PLUGINSDIR\folder.mjs" "${STAGE}\app\apps\windows\src\folder.mjs"
  ${EndIf}
  ; Run folder.mjs hidden (CREATE_NO_WINDOW) while pumping UI messages so the directory
  ; page stays responsive, paints its busy message, and answers WM_GETTEXT/WM_PAINT.
  StrCpy $R1 "1"
  System::Call '*(i 68, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0) p.r6'
  System::Call '*(i 0, i 0, i 0, i 0) p.r7'
  System::Call '*(i 0, i 0, i 0, i 0, i 0, i 0, i 0) p.r8'
  StrCpy $4 '"$PLUGINSDIR\node.exe" "$PLUGINSDIR\folder.mjs" "$INSTDIR" ${REQUIRED_KIB} "$PLUGINSDIR\folder-result.txt" ${RESERVE_KIB}'
  System::Call 'kernel32::CreateProcessW(p 0, w r4, p 0, p 0, i 0, i 0x08000000, p 0, p 0, p r6, p r7) i.r5'
  ${If} $5 != 0
    System::Call '*$7(p.r2, p.r3)'
    System::Call 'kernel32::CloseHandle(p r3)'
    ${Do}
      System::Call 'user32::MsgWaitForMultipleObjects(i 1, p r7, i 0, i 50, i 0x04FF) i.r9'
      ${If} $9 == 0
        ${ExitDo}
      ${EndIf}
      ${Do}
        System::Call 'user32::PeekMessageW(p r8, p 0, i 0, i 0, i 1) i.r9'
        ${If} $9 == 0
          ${ExitDo}
        ${EndIf}
        System::Call 'user32::TranslateMessage(p r8)'
        System::Call 'user32::DispatchMessageW(p r8)'
      ${Loop}
    ${Loop}
    System::Call 'kernel32::GetExitCodeProcess(p r2, *i .R1)'
    System::Call 'kernel32::CloseHandle(p r2)'
  ${EndIf}
  System::Free $6
  System::Free $7
  System::Free $8
  StrCpy $R0 ""
  ${If} $R1 != "0"
    StrCpy $R0 "Non riesco a controllare la cartella $INSTDIR (codice $R1). Scegline un'altra."
    ${If} $R1 == "2"
      FileOpen $1 "$PLUGINSDIR\folder-result.txt" r
      ${IfNot} ${Errors}
        FileReadUTF16LE $1 $R0
        FileClose $1
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $9
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
FunctionEnd

Function DirectoryLeave
  GetDlgItem $2 $HWNDPARENT 1
  GetDlgItem $3 $HWNDPARENT 3
  GetDlgItem $6 $HWNDPARENT 2
  EnableWindow $2 0
  EnableWindow $3 0
  EnableWindow $6 0
  EnableWindow $mui.DirectoryPage.Directory 0
  EnableWindow $mui.DirectoryPage.BrowseButton 0
  ${NSD_SetText} $mui.DirectoryPage.SpaceAvailable "Controllo la cartella e lo spazio disponibile..."
  ShowWindow $mui.DirectoryPage.SpaceAvailable ${SW_SHOW}
  System::Call 'user32::LoadCursor(p 0, p 32514) p.r4'
  System::Call 'user32::SetCursor(p r4) p.r5'
  System::Call 'user32::UpdateWindow(p $mui.DirectoryPage)'
  System::Call 'user32::UpdateWindow(p $HWNDPARENT)'
  Call CheckFolder
  System::Call 'user32::SetCursor(p r5)'
  ShowWindow $mui.DirectoryPage.SpaceAvailable ${SW_HIDE}
  ${NSD_SetText} $mui.DirectoryPage.SpaceAvailable ""
  EnableWindow $mui.DirectoryPage.BrowseButton 1
  EnableWindow $mui.DirectoryPage.Directory 1
  EnableWindow $6 1
  EnableWindow $3 1
  EnableWindow $2 1
  ${If} $R0 != ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "$R0"
    Abort
  ${EndIf}
  StrCpy $Updating "0"
  ${If} ${FileExists} "$INSTDIR\data\config\owner.json"
    StrCpy $Updating "1"
  ${EndIf}
FunctionEnd

; ---- the owner's email (new installs only) ----

Function EmailPage
  ${If} $Updating == "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "Il tuo account" "MellodifAI crea un account solo per te, su questo PC."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 36u "Scrivi la tua email. Serve come nome del tuo account: l'app ti fa entrare da sola quando la apri dall'icona, senza password."
  Pop $0
  ${NSD_CreateText} 0 44u 100% 13u $Email
  Pop $EmailField
  nsDialogs::Show
FunctionEnd

Function EmailLeave
  ${NSD_GetText} $EmailField $Email
  StrLen $0 $Email
  ${If} $0 < 6
    MessageBox MB_ICONEXCLAMATION|MB_OK "Scrivi un'email valida, per esempio nome@esempio.it."
    Abort
  ${EndIf}
FunctionEnd

; ---- sections ----

Section "MellodifAI" SecApp
  SectionIn RO
  SetShellVarContext current
  ; Silent installs skip the folder page, so its checks are repeated here.
  AddSize ${ADDITIONAL_KIB}
  Call CheckFolder
  ${If} $R0 != ""
    MessageBox MB_ICONSTOP|MB_OK "$R0" /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
  ${If} $Updating == "0"
  ${AndIf} $Email == ""
    MessageBox MB_ICONSTOP|MB_OK "Manca l'email del tuo account (/EMAIL=...)." /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\app\apps\windows\src\run.mjs"
    DetailPrint "Spengo la versione installata..."
    nsExec::ExecToLog /TIMEOUT=600000 '${NODE} ${RUN} stop'
    Pop $0
    DetailPrint "Rimuovo i file della versione precedente (i tuoi dati restano)..."
    RMDir /r "$INSTDIR\app"
  ${EndIf}
  SetOutPath "$INSTDIR"
  File "${STAGE}\mellodifai.ico"
  File "${STAGE}\MellodifAI.exe"
  File "${STAGE}\THIRD-PARTY.txt"
  SetOutPath "$INSTDIR\node"
  File /r "${STAGE}\node\*.*"
  SetOutPath "$INSTDIR\pnpm"
  File /r "${STAGE}\pnpm\*.*"
  SetOutPath "$INSTDIR\app"
  File /r "${STAGE}\app\*.*"
  CreateDirectory "$INSTDIR\data"
  SetOutPath "$INSTDIR"

  WriteUninstaller "$INSTDIR\Disinstalla MellodifAI.exe"
  WriteRegStr HKCU "${APP_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_KEY}" "Version" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\mellodifai.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Disinstalla MellodifAI.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Disinstalla MellodifAI.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${INSTALLED_KIB}

  CreateDirectory "$SMPROGRAMS\${APP}"
  CreateShortcut "$SMPROGRAMS\${APP}\MellodifAI.lnk" ${LAUNCHER} 'start' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Apri MellodifAI"
  CreateShortcut "$SMPROGRAMS\${APP}\Ferma MellodifAI.lnk" ${LAUNCHER} 'stop' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Spegni MellodifAI"
  CreateShortcut "$SMPROGRAMS\${APP}\Salva un backup.lnk" ${LAUNCHER} 'backup' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Salva database e file in data\backups"
  CreateShortcut "$SMPROGRAMS\${APP}\Ripristina un backup.lnk" ${NODE} '${RUN} restore' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Torna a un backup salvato"
  CreateShortcut "$SMPROGRAMS\${APP}\Stato di MellodifAI.lnk" ${NODE} '${RUN} status' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Cosa è acceso"
  CreateShortcut "$SMPROGRAMS\${APP}\Le tue chiavi.lnk" "$WINDIR\notepad.exe" '"$INSTDIR\data\config\worker.env"' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Chiavi kie e OpenRouter"
  CreateShortcut "$SMPROGRAMS\${APP}\Cartella dei backup.lnk" "$WINDIR\explorer.exe" '"$INSTDIR\data\backups"' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Apri i backup"
  CreateShortcut "$SMPROGRAMS\${APP}\Disinstalla MellodifAI.lnk" "$INSTDIR\Disinstalla MellodifAI.exe" "" "$INSTDIR\mellodifai.ico" 0

  DetailPrint "Preparo MellodifAI (la prima volta 5-35 minuti, a seconda del PC e della connessione)..."
  ${If} ${Silent}
    nsExec::ExecToLog /TIMEOUT=3600000 '${NODE} ${RUN} install --email "$Email" --no-browser --unattended'
  ${ElseIf} $Updating == "1"
    nsExec::ExecToLog /TIMEOUT=3600000 '${NODE} ${RUN} install --unattended'
  ${Else}
    nsExec::ExecToLog /TIMEOUT=3600000 '${NODE} ${RUN} install --email "$Email" --unattended'
  ${EndIf}
  Pop $0
  ${If} $0 != "0"
    StrCpy $Failure "Preparazione interrotta (codice $0)."
    FileOpen $1 "$INSTDIR\data\install-result.txt" r
    ${IfNot} ${Errors}
      FileReadUTF16LE $1 $2
      FileReadUTF16LE $1 $3
      FileClose $1
      StrCpy $Failure "$2Dettagli: $3"
    ${EndIf}
    DetailPrint "$Failure"
    SetErrorLevel 2
  ${EndIf}
SectionEnd

; A link the owner already has under the same name (for example one that opens another
; MellodifAI installation) is never replaced: ours gets the free name, recorded for uninstall.
!macro OwnLink FOLDER VALUE
  ReadRegStr $3 HKCU "${APP_KEY}" "${VALUE}"
  ${If} $3 == ""
    StrCpy $3 "MellodifAI.lnk"
    ${If} ${FileExists} "${FOLDER}\MellodifAI.lnk"
      StrCpy $3 "MellodifAI app.lnk"
    ${EndIf}
    WriteRegStr HKCU "${APP_KEY}" "${VALUE}" $3
  ${EndIf}
!macroend

Section "Icona sul desktop" SecDesktop
  SetShellVarContext current
  !insertmacro OwnLink "$DESKTOP" "DesktopLink"
  CreateShortcut "$DESKTOP\$3" ${LAUNCHER} 'start' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Apri MellodifAI"
SectionEnd

Section "Avvio automatico" SecAutostart
  SetShellVarContext current
  !insertmacro OwnLink "$SMSTARTUP" "StartupLink"
  CreateShortcut "$SMSTARTUP\$3" ${LAUNCHER} 'autostart' "$INSTDIR\mellodifai.ico" 0 SW_SHOWNORMAL "" "Accende MellodifAI all'accesso"
SectionEnd

; If the owner cleared Desktop or Startup on an update, remove the recorded shortcut so an
; older node.exe link cannot survive and open a console later.
Section -CleanClearedShortcuts
  SetShellVarContext current
  ${IfNot} ${SectionIsSelected} ${SecDesktop}
    ReadRegStr $3 HKCU "${APP_KEY}" "DesktopLink"
    ${If} $3 != ""
      Delete "$DESKTOP\$3"
      DeleteRegValue HKCU "${APP_KEY}" "DesktopLink"
    ${EndIf}
  ${EndIf}
  ${IfNot} ${SectionIsSelected} ${SecAutostart}
    ReadRegStr $3 HKCU "${APP_KEY}" "StartupLink"
    ${If} $3 != ""
      Delete "$SMSTARTUP\$3"
      DeleteRegValue HKCU "${APP_KEY}" "StartupLink"
    ${EndIf}
  ${EndIf}
SectionEnd

!define MUI_CUSTOMFUNCTION_ONMOUSEOVERSECTION ComponentsDescriptionEnable
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} "L'app ${APP}, il suo motore e i componenti necessari."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "Crea un'icona ${APP} sul desktop."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAutostart} "Accende ${APP} quando entri in Windows, così è pronto dopo un riavvio."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ---- uninstall ----

Function un.onInit
  StrCpy $RemoveData "0"
  ${GetParameters} $1
  ClearErrors
  ${GetOptions} $1 "/REMOVEDATA" $2
  ${IfNot} ${Errors}
    StrCpy $RemoveData "1"
  ${EndIf}
FunctionEnd

Function un.DataPage
  ${If} $RemoveData == "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "I tuoi dati" "Scegli cosa fare con canzoni, video, backup e database di ${APP}."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 28u "Canzoni, video, backup e database si trovano in $INSTDIR\data. Scegli se mantenerli o eliminarli:"
  Pop $0
  ${NSD_CreateRadioButton} 0 36u 100% 24u "Mantieni i dati (consigliato): una nuova installazione nella stessa cartella li ritrova."
  Pop $KeepDataRadio
  ${NSD_CreateRadioButton} 0 66u 100% 24u "Elimina anche canzoni, video, backup e database di ${APP}."
  Pop $DeleteDataRadio
  ${NSD_Check} $KeepDataRadio
  nsDialogs::Show
FunctionEnd

Function un.DataLeave
  ${NSD_GetState} $DeleteDataRadio $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $RemoveData "1"
  ${Else}
    StrCpy $RemoveData "0"
  ${EndIf}
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  ${If} ${FileExists} "$INSTDIR\app\apps\windows\src\run.mjs"
    DetailPrint "Spengo MellodifAI..."
    nsExec::ExecToLog /TIMEOUT=600000 '${NODE} ${RUN} stop'
    Pop $0
  ${EndIf}
  ${If} $RemoveData == "1"
  ${AndIf} ${FileExists} "$INSTDIR\app\apps\windows\src\run.mjs"
    DetailPrint "Spengo tutto prima di eliminare i dati..."
    ; run.mjs deletes the data only after everything of the install stopped and exits 0
    ; only when the folder is gone; any other result keeps the data where it is.
    nsExec::ExecToLog /TIMEOUT=900000 '${NODE} ${RUN} remove-data --yes'
    Pop $0
    ${If} $0 != "0"
      MessageBox MB_ICONEXCLAMATION|MB_OK "Non ho eliminato i dati di ${APP} (codice $0): qualcosa è ancora acceso. Restano in $INSTDIR\data. Riavvia il PC e cancella la cartella a mano se vuoi." /SD IDOK
    ${EndIf}
  ${EndIf}
  ; Only the links this installer recorded; never a same-named link of the owner's.
  ReadRegStr $3 HKCU "${APP_KEY}" "DesktopLink"
  ${If} $3 != ""
    Delete "$DESKTOP\$3"
  ${EndIf}
  ReadRegStr $3 HKCU "${APP_KEY}" "StartupLink"
  ${If} $3 != ""
    Delete "$SMSTARTUP\$3"
  ${EndIf}
  RMDir /r "$SMPROGRAMS\${APP}"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\pnpm"
  Delete "$INSTDIR\mellodifai.ico"
  Delete "$INSTDIR\MellodifAI.exe"
  Delete "$INSTDIR\THIRD-PARTY.txt"
  Delete "$INSTDIR\Disinstalla MellodifAI.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "${APP_KEY}"
SectionEnd

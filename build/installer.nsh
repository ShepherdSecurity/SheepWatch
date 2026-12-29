!macro customInstall
  CreateShortCut "$SMPROGRAMS\SheepWatch Kiosk.lnk" "$INSTDIR\SheepWatch.exe" "--kiosk"
!macroend
!macro customUnInstall
  Delete "$SMPROGRAMS\SheepWatch Kiosk.lnk"
!macroend

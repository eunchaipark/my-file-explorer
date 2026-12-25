; 앱을 지울 때 할 일. tauri.conf.json의 installerHooks가 설치 프로그램에 넣는다.

!macro NSIS_HOOK_PREUNINSTALL
  ; 기본 탐색기로 지정해 두었으면 원래대로 돌린다. 업데이트할 때는 그대로 둔다.
  ${If} $UpdateMode <> 1
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --restore-explorer'
  ${EndIf}
!macroend

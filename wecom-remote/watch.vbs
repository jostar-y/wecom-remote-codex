Option Explicit
Dim fso, dir, shell, ps
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set shell = CreateObject("WScript.Shell")
ps = shell.ExpandEnvironmentStrings("%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe")
shell.Run """" & ps & """ -NoProfile -NonInteractive -WindowStyle Hidden -File """ & dir & "\watch.ps1""", 0, False

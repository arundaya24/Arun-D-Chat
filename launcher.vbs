Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

projectPath = shell.ExpandEnvironmentStrings("%USERPROFILE%") & "\OneDrive\Documents\arun-d'chat"

Set shell = CreateObject("WScript.Shell")

shell.CurrentDirectory = projectPath

Set process = shell.Exec("cmd /c npm run dev")

WScript.Sleep 3000

shell.Run "http://localhost:3000", 1, False

Do While process.Status = 0
    WScript.Sleep 1000
Loop

If fso.FileExists(projectPath & "\.launcher.lock") Then
    fso.DeleteFile projectPath & "\.launcher.lock"
End If
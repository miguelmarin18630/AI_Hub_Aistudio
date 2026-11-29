' Subir_A_GitHub_Automatico.vbs
' Lanza Subir_A_GitHub.bat de forma silenciosa (sin ventana) para el Programador de tareas.
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c ""C:\Proyectos\AI_Hub_Aistudio\Subir_A_GitHub.bat""", 0, False
Set WshShell = Nothing

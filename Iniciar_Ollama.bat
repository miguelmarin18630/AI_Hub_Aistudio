@echo off
setlocal
set "OLLAMA_VULKAN=0"
set "OLLAMA_KEEP_ALIVE=30m"
set "OLLAMA_HOST=127.0.0.1:11434"
start "" "C:\Users\Migue\AppData\Local\Programs\Ollama\ollama app.exe"
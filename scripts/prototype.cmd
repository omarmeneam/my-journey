@echo off
rem Starts the already-built v0.2 prototype on its throwaway sandbox profile (run "npm run prototype" once to build it).
cd /d "%~dp0.."
node scripts\prototype.mjs --no-build

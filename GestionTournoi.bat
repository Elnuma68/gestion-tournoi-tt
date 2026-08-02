@echo off
REM ============================================================================
REM Lanceur de secours : demarre l'application via Node.js installe sur le PC.
REM A utiliser uniquement si GestionTournoi.exe ne fonctionne pas sur ce PC
REM (ce lanceur necessite que Node.js soit installe sur le PC, contrairement
REM a GestionTournoi.exe qui est autonome).
REM ============================================================================

cd /d "%~dp0"
echo Demarrage de l'application de gestion de tournois...
node server.js
pause

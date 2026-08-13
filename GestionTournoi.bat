@echo off
REM ============================================================================
REM Lanceur de secours : demarre l'application via Node.js installe sur le PC.
REM A utiliser uniquement si GestionTournoi.exe ne fonctionne pas sur ce PC
REM (ce lanceur necessite que Node.js soit installe sur le PC, contrairement
REM a GestionTournoi.exe qui est autonome).
REM
REM GESTION_TOURNOI_DOSSIER_BASE force l'utilisation de dist/data (la MEME
REM base que GestionTournoi.exe) — indispensable : sans cette variable,
REM "node server.js" utiliserait par defaut la base de developpement du
REM projet (differente, vide de vos vraies donnees), cf. cheminsBase.js.
REM ============================================================================

cd /d "%~dp0"
set GESTION_TOURNOI_DOSSIER_BASE=%~dp0dist
echo Demarrage de l'application de gestion de tournois...
node server.js
pause

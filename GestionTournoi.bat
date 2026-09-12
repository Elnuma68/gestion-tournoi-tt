@echo off
REM ============================================================================
REM Lanceur de secours : demarre l'application via Node.js installe sur le PC.
REM A utiliser uniquement si GestionTournoi.exe ne fonctionne pas sur ce PC
REM (ce lanceur necessite que Node.js soit installe sur le PC, contrairement
REM a GestionTournoi.exe qui est autonome).
REM
REM Structure du dossier AGR : le code technique vit dans tech/, les vraies
REM donnees (base, documents deposes, sauvegardes) dans data/, a la racine,
REM a cote de ce lanceur et de GestionTournoi.exe.
REM
REM GESTION_TOURNOI_DOSSIER_BASE force l'utilisation du dossier AGR (celui de
REM ce lanceur, qui contient data/) comme base — EXACTEMENT ce que
REM GestionTournoi.exe deduit tout seul de son propre emplacement
REM (cf. tech/src/db/cheminsBase.js, qui ajoute lui-meme "data" au bout de ce
REM chemin) — indispensable : sans cette variable, "node server.js" lance
REM depuis tech/ utiliserait par defaut la base de developpement de tech/
REM (differente, vide de vos vraies donnees).
REM ============================================================================

cd /d "%~dp0"
set GESTION_TOURNOI_DOSSIER_BASE=%~dp0
cd tech
echo Demarrage de l'application de gestion de tournois...
node server.js
pause

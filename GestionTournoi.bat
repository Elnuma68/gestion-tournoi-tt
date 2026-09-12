@echo off
REM ============================================================================
REM Lanceur de secours : demarre l'application via Node.js installe sur le PC.
REM A utiliser uniquement si GestionTournoi.exe ne fonctionne pas sur ce PC
REM (ce lanceur necessite que Node.js soit installe sur le PC, contrairement
REM a GestionTournoi.exe qui est autonome).
REM
REM Structure du dossier AGR : le code technique vit dans tech/ (qui contient
REM aussi la base active, dans tech/base/ — jamais a ouvrir), data/ ne
REM contient que ce que vous consultez vous-meme (documents deposes par les
REM clubs, sauvegardes), a la racine, a cote de ce lanceur et de
REM GestionTournoi.exe.
REM
REM GESTION_TOURNOI_DOSSIER_BASE force l'utilisation du dossier AGR (celui de
REM ce lanceur) comme base — EXACTEMENT ce que GestionTournoi.exe deduit tout
REM seul de son propre emplacement (cf. tech/src/db/cheminsBase.js) —
REM indispensable : sans cette variable, "node server.js" lance depuis tech/
REM utiliserait par defaut la base de developpement de tech/data/
REM (differente, vide de vos vraies donnees).
REM ============================================================================

cd /d "%~dp0"
set GESTION_TOURNOI_DOSSIER_BASE=%~dp0
cd tech
echo Demarrage de l'application de gestion de tournois...
node server.js
pause

@echo off
REM ============================================================================
REM Lance l'application en MODE DEMONSTRATION : joueurs fictifs, pour repeter
REM un tournoi avant le jour J.
REM
REM La demonstration a son propre dossier (demo\, a cote de ce fichier) et sa
REM propre adresse (http://localhost:3002). La vraie base (tech\base\) n'est ni
REM lue ni modifiee, meme si GestionTournoi.exe est ouvert en meme temps.
REM
REM GESTION_TOURNOI_DOSSIER_BASE est indispensable : un GestionTournoi.exe trop
REM ancien ignore --demo, mais respecte ce dossier. Il ouvrirait donc une base
REM vide dans demo\, jamais la vraie.
REM ============================================================================

setlocal
cd /d "%~dp0"
set "GESTION_TOURNOI_DOSSIER_BASE=%~dp0demo"

:lancer
if not exist GestionTournoi.exe goto avecnode
echo Demarrage de la demonstration...
GestionTournoi.exe --demo
goto fin

:avecnode
echo Demarrage de la demonstration avec Node.js...
node tech\server.js --demo

:fin
REM 75 = bouton "Recommencer a zero" : on relance avec une base neuve.
if "%errorlevel%"=="75" goto lancer
pause

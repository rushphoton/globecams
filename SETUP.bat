@echo off
setlocal enabledelayedexpansion
title GlobeCams - set up and deploy
color 0B
echo.
echo   ============================================================
echo     GlobeCams - one-time setup and deploy
echo   ============================================================
echo.
echo   This does five things:
echo     1. checks you have Node.js and Git
echo     2. installs the project's libraries
echo     3. pushes the code to github.com/rushphoton/globecams
echo     4. signs you in to Cloudflare (opens your browser once)
echo     5. creates the database and deploys the site
echo.
echo   You will be asked to approve two things in your browser.
echo   Nothing here costs money. Do not enter a card anywhere.
echo.
pause

cd /d "%~dp0"
if not exist "globecams\package.json" (
  if not exist "globecams-repo.zip" (
    echo.
    echo   ERROR: globecams-repo.zip is not next to this file.
    echo   Both files must sit on your Desktop together.
    echo.
    pause & exit /b 1
  )
  echo   Unpacking globecams-repo.zip ...
  tar -xf "globecams-repo.zip"
  if errorlevel 1 (
    echo   Could not unpack it. Right-click globecams-repo.zip, choose
    echo   "Extract All", accept the default location, then run this again.
    pause & exit /b 1
  )
)
cd /d "%~dp0globecams"

echo.
echo   [1/5] Checking Node.js and Git...
where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo   Node.js is not installed. Download the button marked "LTS" from
  echo     https://nodejs.org
  echo   Run the installer, click Next until it finishes, then CLOSE this
  echo   window and double-click this file again.
  echo.
  start https://nodejs.org
  pause & exit /b 1
)
where git >nul 2>&1
if errorlevel 1 (
  echo.
  echo   Git is not installed. Download it from
  echo     https://git-scm.com/download/win
  echo   Run the installer, accept every default, then CLOSE this window
  echo   and double-click this file again.
  echo.
  start https://git-scm.com/download/win
  pause & exit /b 1
)
for /f "tokens=*" %%v in ('node --version') do echo         Node %%v
for /f "tokens=3" %%v in ('git --version') do echo         Git  %%v

echo.
echo   [2/5] Installing libraries (about a minute, lots of text is normal)...
call npm install --no-audit --no-fund
if errorlevel 1 ( echo   ERROR: npm install failed. & pause & exit /b 1 )

echo.
echo   [3/5] Pushing the code to GitHub...
if not exist ".git" ( git init -q & git branch -M main )
git config user.email "ray.hr.wan@gmail.com" >nul 2>&1
git config user.name  "rushphoton"           >nul 2>&1
git add -A >nul 2>&1
git diff --cached --quiet || git commit -q -m "GlobeCams: zero-cost Cloudflare edge build"
git remote remove origin >nul 2>&1
git remote add origin https://github.com/rushphoton/globecams.git
echo         A browser window may open asking you to sign in to GitHub. Approve it.
git push -u origin main
if errorlevel 1 (
  echo.
  echo   The push did not succeed. Most likely the sign-in window was
  echo   dismissed. Run this file again and approve it.
  echo.
  pause & exit /b 1
)
echo         Pushed to https://github.com/rushphoton/globecams

echo.
echo   [4/5] Signing in to Cloudflare...
echo         Your browser will open. Choose the FREE plan if it asks.
echo         Do not enter a card.
call npx --yes wrangler login
if errorlevel 1 ( echo   ERROR: Cloudflare sign-in failed. & pause & exit /b 1 )
call npx --yes wrangler whoami

echo.
echo   [5/5] Creating the database and deploying...
call node scripts/bootstrap.mjs
if errorlevel 1 ( echo   ERROR: could not create the Cloudflare resources. & pause & exit /b 1 )
call npx --yes wrangler d1 execute globecams --remote --file=db/schema.sql -y
if errorlevel 1 ( echo   WARNING: the schema step reported a problem - continuing. )
call npm run build
if errorlevel 1 ( echo   ERROR: the build failed. & pause & exit /b 1 )
call npx --yes wrangler deploy
if errorlevel 1 ( echo   ERROR: the deploy failed. & pause & exit /b 1 )

echo.
echo   ============================================================
echo     DONE. Your site is live at the https://...workers.dev
echo     address printed just above.
echo.
echo     The camera list is EMPTY on purpose - a camera only appears
echo     once its licence has been read and recorded. Tell Claude the
echo     address and it will fill the catalogue for you.
echo   ============================================================
echo.
pause

@echo off
REM bridge/run-host.bat — Windows launcher for the Mega-Grab Native Messaging host
REM Set WIDEVINE_DEVICE_WVD to the absolute path of your .wvd file.

if "%WIDEVINE_DEVICE_WVD%"=="" (
  set "WIDEVINE_DEVICE_WVD=%USERPROFILE%\widevine\device.wvd"
)

REM Adjust this path to the Node.js executable on your system
set "NODE_EXE=node"

REM Adjust this path to the location of host.mjs
set "HOST_MJS=%~dp0host.mjs"

"%NODE_EXE%" "%HOST_MJS%"
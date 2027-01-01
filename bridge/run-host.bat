@echo off
setlocal
if "%WIDEVINE_DEVICE_WVD%"=="" set WIDEVINE_DEVICE_WVD=%USERPROFILE%\widevine\device.wvd
node "%~dp0host.mjs"


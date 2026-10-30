@echo off
cd /d C:\KLTN\MEPLANT\medplant\backend
python -m uvicorn app.main:app --port 8000
pause
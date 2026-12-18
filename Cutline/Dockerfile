FROM python:3.12-slim
WORKDIR /studio
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core tesseract-ocr && rm -rf /var/lib/apt/lists/* && useradd -m studio && mkdir /data && chown studio:studio /data
COPY requirements*.txt ./
RUN pip install --no-cache-dir -r requirements-server.txt pytesseract
COPY app.py .
COPY backend backend
COPY static static
COPY templates templates
ENV DATA_DIR=/data PYTHONUNBUFFERED=1
USER studio
CMD ["gunicorn","--bind","0.0.0.0:5000","--threads","4","--timeout","180","app:app"]

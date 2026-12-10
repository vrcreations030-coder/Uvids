FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --upgrade yt-dlp
WORKDIR /app
COPY server.py /app/server.py
RUN useradd --system --uid 10001 --create-home appuser && mkdir -p /tmp/uvids-media && chown -R appuser:appuser /app /tmp/uvids-media
USER appuser
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8788/health', timeout=2)"
CMD ["python", "/app/server.py"]

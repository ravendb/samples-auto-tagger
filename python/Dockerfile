FROM python:3.13-slim

WORKDIR /app

RUN pip install --no-cache-dir uv

COPY pyproject.toml .
RUN uv pip install --system --no-cache -r pyproject.toml

COPY app/ ./app/

EXPOSE 5000

CMD ["python", "-m", "app.main"]

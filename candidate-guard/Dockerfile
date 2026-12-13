FROM python:3.13-slim
WORKDIR /service
RUN pip install --no-cache-dir Pillow==13.0.0 && useradd --uid 10001 --no-create-home guard
COPY server.py normalize.py ./
USER 10001:10001
EXPOSE 8091
CMD ["python", "server.py"]

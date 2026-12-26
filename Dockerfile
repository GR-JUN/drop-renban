FROM electronuserland/builder:wine
# 仮想画面での通しテスト用
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb xauth libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /project
CMD ["sh", "-c", "npm install && npm test && npm run test:ui && npm run dist"]

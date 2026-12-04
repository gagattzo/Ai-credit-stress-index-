FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node . .
USER node
ENV PORT=7860
EXPOSE 7860
CMD ["node", "server.js"]

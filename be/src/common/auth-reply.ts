import type { FastifyReply } from 'fastify';

/** auth lib gọi setHeader — map sang Fastify reply */
export function replyForAuthCookies(reply: FastifyReply) {
  return {
    setHeader(name: string, value: string) {
      reply.header(name, value);
    },
  };
}
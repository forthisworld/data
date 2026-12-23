/** The part of the Workers runtime the app uses. Bindings are declared in cloudflare.config.ts. */
declare module 'cloudflare:workers' {
    export const env: { CONTRIB_LIMITER?: import('@/lib/contrib/limit').Limiter };
}

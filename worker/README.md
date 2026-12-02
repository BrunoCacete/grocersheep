# Servidor de preços do GrocerSheep

Servidor pequeno no **Cloudflare Workers**. Fica entre a app e o Apify:

```
Telemóvel → servidor → já tem o resultado? → sim: devolve logo (grátis)
                                           → não: pede ao Apify, guarda, devolve
```

- **Cache partilhada:** os resultados ficam guardados 8 horas, por loja e por pesquisa, para **todos** os utilizadores. Uma pesquisa sem resultados fica guardada só 1 hora.
- **Token Apify só no servidor:** os utilizadores já não precisam de token para ver preços reais. O token continua a servir para a sincronização dos cartões, da lista e do histórico.
- **Protecção de custos:**
  - no máximo 20 pesquisas novas por minuto por visitante;
  - no máximo 150 pesquisas ao Apify por dia (cerca de $18);
  - só aceita pedidos do site da app.

## Instalar (uma vez)

1. Crie uma conta grátis em [cloudflare.com](https://dash.cloudflare.com/sign-up).
2. Num terminal, na pasta do projecto:

   ```bash
   cd worker
   npm install
   npx wrangler login
   ```

   O `login` abre o browser: aceite o pedido do Cloudflare.
3. Crie a cache:

   ```bash
   npx wrangler kv namespace create CACHE
   ```

   O comando mostra um `id`. Cole-o em `wrangler.toml`, no lugar de `PASTE_KV_ID_HERE`.
4. Guarde o token Apify no servidor:

   ```bash
   npx wrangler secret put APIFY_TOKEN
   ```

   Cole o token quando ele o pedir. O token encontra-se em console.apify.com → Settings → API & Integrations.
5. Publique o servidor:

   ```bash
   npm run deploy
   ```

   No fim aparece o endereço do servidor, por exemplo `https://grocersheep-prices.<nome>.workers.dev`. Para testar, abra esse endereço com `/health` no fim. Deve aparecer `{"ok":true}`.
6. Ponha o endereço na app, em `docs/js/apify.js`:

   ```js
   export const SERVER_URL = 'https://grocersheep-prices.<nome>.workers.dev';
   ```

   Depois publique a app como de costume (`npm run release`, commit e push).
7. **Importante:** no Apify, vá a console.apify.com → **Billing → Limits** e defina um limite mensal (por exemplo $20). É a última protecção se algo correr mal.

## Mudar definições

| O quê | Onde |
|---|---|
| Sites autorizados | `ALLOWED_ORIGINS` em `wrangler.toml` |
| Limite diário de pesquisas ao Apify | `DAILY_RUN_LIMIT` em `wrangler.toml` (0 = sem limite) |
| Pesquisas novas por minuto por visitante | `[[ratelimits]]` em `wrangler.toml` |
| Tempo da cache | `CACHE_HOURS` em `src/index.js` |
| Apagar a cache toda | Subir `KEY_VERSION` em `src/index.js` (por exemplo `v2`) |

Depois de cada mudança, volte a publicar com `npm run deploy` (na pasta `worker`).

## Custos e limites do plano grátis

- **Workers:** 100 000 pedidos por dia.
- **KV (a cache):** 100 000 leituras e 1 000 escritas por dia. Cada pesquisa nova escreve uma vez por loja e mais uma no contador diário. Isto dá cerca de 200 pesquisas novas por dia. Se as escritas acabarem, as pesquisas continuam a funcionar, mas deixam de ser guardadas até ao dia seguinte. Nessa altura vale a pena o plano pago, que custa $5 por mês.
- **Apify:** cerca de $0.12 por pesquisa nova às 5 lojas. As pesquisas que vêm da cache não custam nada.

## Ver o que se passa

- **Pedidos e erros em directo:** `npx wrangler tail`.
- **Painel Cloudflare:** Workers & Pages → grocersheep-prices → Metrics.

## Testar no PC

Crie um ficheiro `worker/.dev.vars` com `APIFY_TOKEN=o_seu_token` e corra `npm run dev`. O servidor fica em http://localhost:8787. Este ficheiro nunca vai para o GitHub.

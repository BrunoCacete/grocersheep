# 🐑 GrocerSheep

Lista de compras que encontra o preço mais barato de cada produto no **Tesco**, **Asda**, **Morrisons**, **Sainsbury's** e **Aldi**.

Developed by **[Chlozh Digital](https://www.chlozh.com/en/)**.

## Funcionalidades

- **Pesquisa** em simultâneo nos 5 supermercados, com filtro por loja.
- **Leitor de código de barras** (botão "Scan"): lê o código com a câmara, procura o nome do produto no [Open Food Facts](https://world.openfoodfacts.org) (gratuito) e pesquisa esse nome nas lojas seleccionadas. Funciona melhor com produtos de marca; marcas próprias e frescos podem não estar na base de dados.
- **Histórico de pesquisas** ("Recent searches"): as últimas pesquisas aparecem por baixo da caixa de pesquisa. Um toque repete a pesquisa, o × apaga-a e "Clear" apaga tudo. É sincronizado entre aparelhos, tal como a lista.
- **Ordenação** por preço ou por preço unitário (£/kg, £/litre, por unidade).
- **Selecção** com caixa de verificação e botão "Add to list".
- **Lista de compras** com separadores por loja (All / Tesco / Sainsbury's / Asda / Morrisons / Aldi). Tem quantidades, opção de marcar como comprado, subtotal por loja e total.
- **Importar uma lista** (página List → "Import a list"): cola-se uma lista de outra app, um produto por linha (por exemplo "2 milk" ou "milk x2"). A app procura cada produto nas lojas e propõe o de melhor valor; depois pode trocar, desmarcar ou mudar a quantidade antes de adicionar. Cada produto custa cerca de $0.06 no Apify (só traz os 5 melhores resultados por loja).
- **Cartões de fidelização**: Tesco Clubcard, Nectar (Sainsbury's), Asda Rewards e Morrisons More Card. Os preços com cartão são aplicados automaticamente. O Aldi não tem cartão.
- **Sincronização** dos cartões, da lista e do histórico entre telefone e PC, através da sua conta Apify.
- **Instalável no telefone** (PWA): ícone no ecrã inicial e ecrã inteiro.

## Como funciona

A app é um site estático: tudo corre no browser, sem servidor próprio. Está publicada no **GitHub Pages**, a partir da pasta `docs/`, no endereço **https://grocersheep.chlozh.com**. O domínio está ligado pelo ficheiro `docs/CNAME` e por um registo CNAME `grocersheep` → `brunocacete.github.io` no DNS do chlozh.com, na Hostinger. O endereço antigo, brunocacete.github.io/grocersheep/, redirecciona para o novo. A política de privacidade está em `docs/privacy.html`.

- **Servidor de preços (opcional):** se `SERVER_URL` em `docs/js/apify.js` tiver o endereço do servidor da pasta `worker/`, os preços vêm desse servidor. O servidor tem uma cache partilhada por todos os utilizadores e o seu próprio token Apify, por isso ninguém precisa de token para ver preços reais. As instruções estão em [worker/README.md](worker/README.md).
- **Preços reais sem servidor:** o browser chama directamente o actor Apify [`yappman/uk-supermarket-price-scraper`](https://apify.com/yappman/uk-supermarket-price-scraper). Os sites dos supermercados bloqueiam pedidos automáticos, por isso a recolha passa pelo Apify.
- **"Conta":** na página **Account** cola-se o token Apify, uma vez em cada aparelho. Fica guardado só nesse browser e **nunca vai para o GitHub**.
- **Sincronização:** os cartões e a lista ficam num armazenamento privado chamado `grocersheep` na sua conta Apify (Storage → Key-value stores).
- **Sem token ligado:** a app usa um catálogo de demonstração, com preços fictícios.

- **Estatísticas de visitas:** Cloudflare Web Analytics, sem cookies. Os números estão no painel do Cloudflare → Analytics & Logs → Web Analytics → brunocacete.github.io.

**Custo:** cerca de $0.12 por pesquisa nova às 5 lojas. Os resultados ficam em cache no aparelho durante 1 hora, por isso repetir a mesma pesquisa não custa nada. A sincronização é praticamente gratuita.

## Testar no PC

```bash
npm install
npm start
```

Abra http://localhost:3000

## Publicar alterações

Antes de cada publicação, suba a versão com `npm run release`. O GitHub Pages deixa os browsers guardarem os ficheiros durante 10 minutos; sem uma versão nova, o telefone pode misturar ficheiros novos e antigos. Depois faça commit e push. O site actualiza em 1–2 minutos.

```bash
npm run release
git add -A
git commit -m "Descrição da alteração"
git push
```

## Estrutura

```
docs/                     o site (publicado pelo GitHub Pages)
  index.html, styles.css
  app.js                  interface e lógica da app
  js/apify.js             preços reais + sincronização via Apify
  js/importer.js          leitura de listas coladas e escolha do melhor produto
  js/scanner.js           leitor de código de barras + Open Food Facts
  js/demo.js              catálogo de demonstração
  js/units.js             preços unitários (£/kg, £/litre…)
  js/stores.js            supermercados e cartões
  sw.js, manifest.webmanifest, img/   instalação no telefone (PWA) e ícones
worker/                   servidor de preços com cache partilhada (Cloudflare Workers)
server.js                 servidor local só para pré-visualização
Img/Logo.jpeg             logo original
```

## Logo

O original está em `Img/Logo.jpeg`. A app usa versões geradas a partir dele, em `docs/img/`: o emblema recortado, o logo completo reduzido e os ícones da app. Se mudar o logo, estas versões têm de ser geradas outra vez.

---

© 2026 Chlozh. All rights reserved.

# Design

## D1. Quem escolhe a imagem é o modelo

O trecho com imagem vai ao prompt com o marcador `[[imagem:N]]`; o modelo repete o marcador quando usa o trecho e o motor o troca pelo anexo. O endereço da imagem não vai ao modelo nem ao rastro. Alternativa descartada: anexar a imagem de todo trecho recuperado (a busca traz até `KNOWLEDGE_TOP_K` trechos, muitos sem relação com a resposta).

## D2. Endereço público já existente

Usa o mesmo link `/public/training-images/<token>` entregue ao GPTMaker e o mesmo bloco `IMAGE` do `imbot.v2.Chat.Message.send`. Imagem removida não é anexada (a busca faz `leftJoin` com `training_image` não apagada e do mesmo tenant).

## Riscos

- O modelo pode esquecer o marcador ou usar o errado: conferir no staging com o modelo do piloto.
- O link não tem extensão de arquivo: conferir no staging que o Bitrix e os canais mostram a imagem.
- A janela de conversas e o chat de teste mostram só texto.

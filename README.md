# P2P Secure Chat

Chat desktop para duas pessoas. O Electron roda a interface e um worker gerencia as conexões libp2p. Cada mensagem viaja por uma conexão Noise autenticada pelo PeerID do destino, inclusive quando passa por um relay.

## Instalação

Use Node.js 22 ou mais recente e npm. O módulo nativo `argon2` usa binários pré-compilados quando disponíveis. Nas demais plataformas, instale as ferramentas do `node-gyp` antes do `npm ci`.

```sh
git clone https://github.com/GsMoura033/Chat-p2p.git
cd Chat-p2p/p2p-secure
npm ci
npm start
```

## Conectar dois computadores na mesma rede

1. Abra o Chat P2P nos dois computadores.
2. Em um deles, clique em um endereço **Rede local** na barra lateral para copiá-lo.
3. Cole o endereço completo no outro app e clique em **Conectar**.
4. Envie uma mensagem. Dois sinais de confirmação indicam que o contato recebeu e salvou a mensagem no histórico local.

Para testar no mesmo computador, abra uma segunda instância com outro perfil e copie um endereço **Neste computador**. Use o mesmo diretório na próxima execução se quiser manter o PeerID e o histórico da segunda instância.

```sh
P2P_DATA_DIR="$HOME/.p2p-secure-teste" npm start
```

No PowerShell, rode `$env:P2P_DATA_DIR = "$env:LOCALAPPDATA\P2PSecureChat-Teste"` antes de `npm start` na segunda janela.

## Conectar entre redes diferentes

Se os computadores estão atrás de NAT ou firewall, use um servidor Circuit Relay v2 alcançável pelos dois. O relay encaminha o tráfego cifrado entre os peers e consegue observar metadados de conexão, como identificadores, horários e volume de tráfego.

1. No servidor público, instale as dependências e execute `npm run start:relay`. Libere a entrada TCP na porta `4001` ou escolha outra com `P2P_RELAY_PORT`.
2. Se precisar indicar o endereço público, inicie o relay com `P2P_RELAY_ANNOUNCE=/dns4/relay.seudominio.com/tcp/4001`. Você também pode usar `/ip4/IP_PUBLICO/tcp/4001`. Copie o valor `P2P_RELAY_ADDR` exibido no terminal. Ele inclui o PeerID do relay.
3. No computador que vai **receber a conexão**, inicie o app com o endereço do relay. Exemplo para Linux e macOS:

   ```sh
   P2P_RELAY_ADDR='/dns4/relay.seudominio.com/tcp/4001/p2p/PEER_ID_DO_RELAY' npm start
   ```

   No PowerShell, defina `$env:P2P_RELAY_ADDR` com o mesmo valor antes de `npm start`.

4. No app que recebeu a configuração, copie o endereço identificado como **Relay** e envie-o ao outro contato. No outro app, cole esse endereço e clique em **Conectar**.

O app oferece conversa enquanto ambos estão online. Se o circuito cair ou chegar ao limite do relay, conecte novamente usando o endereço atual do contato.

## Atualizar da versão 0.1

Atualize os dois computadores para o protocolo de chat 2.0. A atualização usa o PeerID existente em `libp2p.key`, lê o formato anterior do histórico e só grava o novo formato quando a conversa recebe ou envia outra mensagem. Antes de atualizar, copie o diretório de dados se quiser guardar um backup.

O perfil padrão fica em `~/.p2p-secure` no Linux e macOS e em `%USERPROFILE%\.p2p-secure` no Windows. Ele guarda `libp2p.key`, `device.key`, `contacts.json` e os arquivos de histórico cifrados em `chats/`. O histórico é cifrado com uma chave derivada do segredo local. Mantenha o perfil privado.

Use **Verificar** em uma conversa online e compare o código exibido com o do seu contato por outro canal confiável. Os dois lados calculam o mesmo código com base no par de PeerIDs autenticados.

## Desenvolvimento

Execute os comandos em `p2p-secure/`.

| Comando | Resultado |
| --- | --- |
| `npm test` | Testes de integração entre daemons e através de relay |
| `npm run lint` | Validação do JavaScript |
| `npm run start:daemon` | Worker de rede em modo standalone |
| `npm run start:relay` | Relay Circuit v2 |
| `npm run build:dir` | App empacotado em `dist/` |
| `npm run build` | Instaladores para a plataforma atual |
| `npm run build:win` | Instalador Windows NSIS |

O fluxo de mensagens da versão 0.2 usa Noise do libp2p. Os módulos experimentais X3DH, Double Ratchet e onion da versão anterior permanecem no código como referência.

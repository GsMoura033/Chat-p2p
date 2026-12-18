# P2P Secure Chat

Chat desktop com texto, voz e vídeo para duas pessoas. Os convites abrem uma conexão WebRTC autenticada pelos PeerIDs. A conexão por endereço usa libp2p com Noise.

## Instalação

Use Node.js 22 ou mais recente e npm. O módulo nativo `argon2` usa binários pré-compilados quando disponíveis. Nas demais plataformas, instale as ferramentas do `node-gyp` antes do `npm ci`.

```sh
git clone https://github.com/GsMoura033/Chat-p2p.git
cd Chat-p2p/p2p-secure
npm ci
npm start
```

## Iniciar uma conversa por código

1. Abra a versão 0.4 nos dois computadores. No primeiro app, clique em **Nova conversa**, **Gerar convite** e **Copiar convite**. Envie o código ao contato por um canal confiável.
2. No segundo app, abra **Nova conversa**, cole o convite em **Código recebido** e clique em **Usar código**. Clique em **Copiar resposta** e envie a resposta de volta.
3. No primeiro app, cole a resposta no mesmo painel e clique em **Usar código**. Mantenha ambos os apps abertos durante a troca. Quem gerou o convite tem 10 minutos para colar a resposta. O outro computador usa seu próprio relógio durante a tentativa de conexão.

Quem responde começa a enviar as próprias verificações quando o WebRTC registra a primeira verificação do contato. Se ambas as redes bloquearem o primeiro pacote, combinem o momento para a pessoa que respondeu clicar em **Iniciar tentativa direta** enquanto a outra clica em **Usar código**. Com TURN configurado, o botão passa a se chamar **Iniciar conexão**.

Texto, voz e vídeo usam WebRTC. O app usa o servidor STUN público do Google para descobrir endereços para o convite. Use `P2P_STUN_URL` para escolher o servidor ou defina a variável com valor vazio para desativar STUN. O histórico local pode ser aberto depois de reconectar ao mesmo PeerID.

Se um dos participantes tem um endereço público, use `P2P_WEBRTC_UDP_RANGE=50060-50079` nesse dispositivo para limitar as portas UDP locais do WebRTC. A faixa precisa estar acessível no firewall desse dispositivo durante o teste. Use o endereço público do participante e deixe o TURN desativado ao verificar a rota direta. Em um contêiner com rede bridge, a faixa UDP também precisa ser encaminhada ao contêiner.

## Usar TURN em redes restritas

O WebRTC tenta usar rotas diretas e pode escolher a rota TURN quando ela está disponível. O servidor encaminha o tráfego WebRTC cifrado e pode observar metadados, como endereços e volume de tráfego.

1. Use a versão 0.4.5 ou posterior nos dois dispositivos. Abra **Configurar TURN** na barra lateral.
2. Informe a URL fornecida pelo responsável pelo servidor, como `turn:turn.exemplo.com:3478?transport=tcp` ou `turns:turn.exemplo.com:5349`, e as credenciais. Clique em **Ativar TURN**. A configuração digitada vale até fechar o aplicativo.
3. Gere um convite novo ou conecte-se pelo endereço do contato. O diagnóstico mostra `relay` quando o WebRTC seleciona uma rota retransmitida. Durante uma chamada, o app também exibe **Em chamada via TURN** se essa rota for selecionada.

Com um **Circuit Relay v2** configurado, conectar por um endereço que contém `/p2p-circuit/` permite trocar mensagens e sinalizar chamadas sem sincronizar manualmente a troca de códigos. Ative TURN nos dois computadores para usar voz e vídeo nessa conversa. Quando a conversa já passa por um relay, a chamada usa TURN para a mídia.

Para configurar TURN ao iniciar o app, use `P2P_TURN_URL`, `P2P_TURN_USERNAME` e `P2P_TURN_PASSWORD`. A URL pode conter uma lista separada por vírgulas. Use credenciais emitidas pelo seu servidor.

## Investigar uma falha de conexão

Depois de uma tentativa, clique em **Ver diagnóstico** no painel **Nova conversa** ou na barra lateral. O texto fica visível e pode ser selecionado se **Copiar diagnóstico** falhar. Compare os relatórios dos dois computadores pelo identificador curto do teste. O relatório mostra a validação do código, a coleta de candidatos ICE e as verificações enviadas e recebidas. Para chamadas, também indica problemas de permissão ou disponibilidade do microfone e da câmera.

O app mantém as três tentativas WebRTC mais recentes em memória até fechar. O texto copiado omite mensagens, endereços IP, códigos de convite e credenciais. A comparação ajuda a localizar a etapa da falha, embora nem sempre identifique qual equipamento filtrou o tráfego.

## Conectar por endereço na mesma rede

1. Abra o Chat P2P nos dois computadores.
2. Abra **Conectar por endereço** na barra lateral e copie um endereço **Conexão direta** de um dos apps.
3. Cole o endereço completo no outro app e clique em **Conectar**.
4. Envie uma mensagem. Dois sinais de confirmação indicam que o contato recebeu e salvou a mensagem no histórico local.

Para testar no mesmo computador, abra uma segunda instância com outro perfil e copie um endereço **Neste computador**. Use o mesmo diretório na próxima execução se quiser manter o PeerID e o histórico da segunda instância.

```sh
P2P_DATA_DIR="$HOME/.p2p-secure-teste" npm start
```

No PowerShell, rode `$env:P2P_DATA_DIR = "$env:LOCALAPPDATA\P2PSecureChat-Teste"` antes de `npm start` na segunda janela.

## Ligar por voz ou vídeo

Abra a conversa de um contato conectado diretamente e escolha **Ligar** ou **Vídeo**. O microfone e a câmera começam a ser usados depois que o destinatário aceita. As chamadas usam WebRTC com mídia cifrada entre os dois computadores. A sinalização usa o canal de dados do convite ou a conexão direta libp2p, conforme o modo já conectado.

### Redes diferentes com conexão por endereço

Para abrir a conversa direta entre redes, pelo menos um dos computadores precisa ter uma porta acessível ao outro. Isso funciona com IPv6 público ou com IPv4 público e encaminhamento de porta no roteador. Por exemplo, em Linux ou macOS:

```sh
P2P_LISTEN_ADDR='/ip4/0.0.0.0/tcp/4002' \
P2P_ANNOUNCE_ADDR='/ip4/IP_PUBLICO/tcp/4002' npm start
```

Substitua `IP_PUBLICO` pelo IPv4 real e encaminhe a porta TCP 4002 para esse computador. Em IPv6, use `P2P_LISTEN_ADDR='/ip6/::/tcp/4002'` e anuncie o IPv6 público com `/ip6/ENDERECO/tcp/4002`. Permita a entrada dessa porta no firewall e compartilhe o endereço completo visível na interface. No PowerShell, defina as mesmas variáveis com `$env:P2P_LISTEN_ADDR` e `$env:P2P_ANNOUNCE_ADDR` antes de iniciar.

O texto e a sinalização usam a porta libp2p. Para a mídia da chamada, o WebRTC testa caminhos diretos próprios. A variável opcional `P2P_STUN_URL`, por exemplo `stun:stun.l.google.com:19302`, ajuda a descobrir o endereço público do cliente. O servidor STUN participa apenas da descoberta. Sem a variável, a descoberta usa os endereços locais do computador. Se o NAT ou firewall bloquear todos os caminhos diretos, a chamada informa a falha. Redes com CGNAT sem IPv6 público podem impedir a própria conexão de texto direta.

## Relay opcional para texto

Para trocar mensagens quando a conexão direta estiver indisponível, use um servidor Circuit Relay v2 alcançável pelos dois. O relay encaminha o tráfego cifrado entre os peers e consegue observar metadados de conexão, como identificadores, horários e volume de tráfego.

1. No servidor público, instale as dependências e execute `npm run start:relay`. Libere a entrada TCP na porta `4001` ou escolha outra com `P2P_RELAY_PORT`.
2. Se precisar indicar o endereço público, inicie o relay com `P2P_RELAY_ANNOUNCE=/dns4/relay.seudominio.com/tcp/4001`. Você também pode usar `/ip4/IP_PUBLICO/tcp/4001`. Copie o valor `P2P_RELAY_ADDR` exibido no terminal. Ele inclui o PeerID do relay.
3. No computador que vai **receber a conexão**, inicie o app com o endereço do relay. Exemplo para Linux e macOS:

   ```sh
   P2P_RELAY_ADDR='/dns4/relay.seudominio.com/tcp/4001/p2p/PEER_ID_DO_RELAY' npm start
   ```

   No PowerShell, defina `$env:P2P_RELAY_ADDR` com o mesmo valor antes de `npm start`.

4. No app que recebeu a configuração, copie o endereço identificado como **Relay** e envie-o ao outro contato. No outro app, cole esse endereço e clique em **Conectar**.

O app oferece conversa enquanto ambos estão online. Se o circuito cair ou chegar ao limite do relay, conecte novamente usando o endereço atual do contato. Para iniciar uma chamada de uma conversa por Circuit Relay, ative TURN nos dois dispositivos.

## Atualizar o app

Atualize os dois computadores para a versão 0.4 para usar convites. A conexão por endereço mantém compatibilidade com texto e chamadas da versão 0.3. A atualização usa o PeerID existente em `libp2p.key`, lê o formato anterior do histórico e só grava o novo formato quando a conversa recebe ou envia outra mensagem. Antes de atualizar, copie o diretório de dados se quiser guardar um backup.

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

O fluxo de mensagens usa Noise do libp2p. Os módulos experimentais X3DH, Double Ratchet e onion da versão anterior permanecem no código como referência.

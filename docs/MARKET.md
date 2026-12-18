# Market notes

These are our research notes for Packet: why we think people want this, where they already are, what exists on CKB today, and how big a first market could be. Every number from outside has a source next to it. Our own sizing is a set of stated assumptions, not data.

## The behaviour already exists

Sending small, playful amounts of money to a group is a habit, not something we have to teach.

- **WeChat red envelopes** launched in 2014. More than 5 million people used them in the first two days. Source: [The Next Web](https://thenextweb.com/asia/2014/02/05/messaging-app-wechat-brings-chinese-new-year-traditions-into-the-mobile-era/)
- Red envelopes pulled people into WeChat payments: payments users went from about 30 million to 100 million in a month. Source: [Fast Company](https://www.fastcompany.com/3065255/china-wechat-tencent-red-envelopes-and-social-money)
- In the 2019 Lunar New Year week, 823 million people sent or received WeChat red packets. Source: [China Daily](https://govt.chinadaily.com.cn/s/201902/11/WS5c627409498e27e338038289/post-1990-generation-dominates-wechat-red-packets.html)
- More than 26,000 companies sent custom branded red packets in 2019, so businesses use them too, not just families. Source: [Shanghai Daily via PressReader](https://www.pressreader.com/china/shanghai-daily/20190212/281685436103276)

What we take from this: the red packet is a proven way to get people to receive money for the first time. WeChat used it to onboard tens of millions of payment users. Packet tries the same thing for Fiber.

## Crypto users want it too

- **Binance Red Packet** lets users send crypto to others as a red packet, so the largest exchange already treats this as a feature worth building. Source: [Binance FAQ](https://www.binance.com/en-IN/support/faq/detail/6202e6d8dd5b4119801e0e2ecea22790)
- 70% of the people who redeemed Binance holiday gift cards were new users. Gifts bring in people who were not there before. Source: [Forkast](https://forkast.news/?p=52357)

What we take from this: inside crypto, gifting works as acquisition. The catch on an exchange is that the receiver needs an account there. Packet's receiver needs nothing but a first name until they cash out.

## Where people are: Telegram

- Telegram has about 1 billion monthly users. Source: [TechCrunch](https://techcrunch.com/?p=2983530)

Crypto communities mostly live in Telegram groups. That is why Packet links preview well in Telegram, and why it can open as a Telegram Mini App, so a packet can be opened without leaving the chat.

## Prior art on CKB

Red packets on CKB are not a new idea, which is a good sign: people in this ecosystem have wanted them for a while.

- **pckt**, discussed on the Nervos forum. Source: [Nervos Talk](https://talk.nervos.org/t/10220)
- **JoyGift**, another CKB red packet app.
- **Felix**. Source: [GitHub, xxuejie/felix](https://github.com/xxuejie/felix)
- **Fiber Link**. Source: [GitHub, Keith-CY/fiber-link](https://github.com/Keith-CY/fiber-link)

The L1 red packets (pckt, JoyGift, Felix) share the same limits: the receiver needs a wallet first, and each claim is its own on-chain transaction with its own cell of at least 61 CKB. Packet moves the sending side to Fiber: the sender pays once, and nobody needs a wallet until they choose to cash out.

## Sizing

We do not have data on how many crypto communities would use Packet, so the numbers below are assumptions we chose and wrote down, so anyone can change them and redo the math.

**TAM (everyone who could use it).** Every group chat where people already send each other small amounts of money. The behaviour reaches hundreds of millions of people (823 million in one WeChat week), and Telegram alone has about 1 billion monthly users. We do not put a single CKB number on this. It only says the ceiling is very far away.

**SAM (who we could reach with Fiber today).** Crypto communities that run giveaways or tips in group chats.

- Assumption: 10,000 such communities.
- Assumption: each runs 4 drops a month.
- Assumption: 20 people open each drop.
- That gives 10,000 x 4 x 20 = **800,000 claims a month.**

**SOM (what we could realistically get first).** The communities we can reach ourselves, through the CKB and Fiber ecosystem and people we know.

- Assumption: 50 communities.
- Same 4 drops a month and 20 people per drop.
- That gives 50 x 4 x 20 = **4,000 opens a month.**

The SOM is the number we would hold ourselves to first. Each of those 4,000 opens is someone receiving money over Fiber, many for the first time.

## What we are not claiming

- We have not measured demand for Packet itself beyond a few early users.
- The WeChat and Binance numbers show the behaviour, not our share of it.
- Packet runs on CKB testnet today. Nothing here is a revenue forecast.

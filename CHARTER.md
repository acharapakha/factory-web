# Factory board

Purpose: The board of a factory's projects in the browser, with a small server of its own.

## Boundary

A client of the factory. It shows one project at a time and sends what its owner decides. Of the engine it takes only the released package `@acharapakha/factory-client`: the generated client (`sdk`) and shared text (`words`). `src/page/` runs in the browser and asks only this app's server. Everything else runs in that server, which alone holds the factory's login: no answer and no page ever contains it. The page imports nothing of the server but types.

What isn't known is said to be unknown. An answer older than a minute, or one that the last question didn't renew, is shown as old, and then nothing says that nobody is needed.

The page's address names its project (`/?project=<id>`), and without a name it is the one of the settings. The project stays the same for as long as the page lives. Another one is opened by a link, so the browser ends the old page with its data, its questions and its presses before the new one begins. Every read and every press names the project. The server opens only a project that the factory lists, and keeps the answers of each apart. The name of the project stands above every view of it. A session is the owner's and opens every project of the factory. The list of all projects belongs to the factory, so it has a store of its own, `src/page/projects-store.ts`.

A project is added, stopped or started by a press like any other. A request to add one is settled by the list, which names the request by its ID: the factory has it, or it refused it and says why. Once refused it stays refused, whatever an older list holds. A stop or a start asks once more. The question closes and says why once the list is old, the factory takes no requests or the project has changed. After a lost answer only its receipt settles it. A refused login forgets a request whose answer was lost, and asked for again it is a new one. That does no harm: the factory refuses a second project with the same repository or team, and a second stop or start names a revision that is over. No request can be sent while the list is old or the factory takes none. `src/page/project-presses.ts` holds these states. A factory without these functions is said to be older, and its board works as before.

If the factory refuses the board's login on a read, the board drops the project's data and cancels outstanding reads. Only the notice and sign-out remain until the refused read succeeds and the board is read afresh.

The parts of a ticket and their order come from its kind of work, which `src/page/path.ts` lists. A part is shown as done only when the factory's records prove it. What only should follow looks different, and what the records can't tell is unknown.

The steps that an agent tells are its own words. They stand in quotes as plain text and under its name, prove nothing, and change neither the parts of the ticket nor what can be decided. One is called present only while the run that told it is at work.

A request for an approval is shown only while the board's last answer has it with the same digest. The buttons that decide it stand there only when, in addition, that answer is fresh, both answers say that a decision is possible, and the whole change could be read and is on the page. A change with a file that can't be shown is decided in the terminal.

Each button sends one press: what to do, to what, in which state it was shown, and an ID that is made for this press alone. After a lost answer only a receipt of the factory settles a press. The page reads it with every new board, and sends the press again only with the same ID, so the factory carries it out once. Until it is settled its button makes no other press, and of the three answers to a request only one can be open. The owner can stop waiting for a press, and the page says that this doesn't take it back. How a press ended stays until the page of its item or ticket has shown it. `src/page/presses.ts` alone decides all of this. A decision names the digest of the request on the page, and is sent again only while its buttons may stand there. A cancel or resume names the revision of the item, and an instruction the agent and the state of the conversation that the page showed. If that has changed, the factory refuses it. The page says that something is done only after the factory has confirmed it, and what is refused is said in plain words. Cancelling asks once more.

A file's name never gets into an address: links to files hold numbers.

`@acharapakha/factory-client/words` lists the lines of a request that are harmless. Every other line of the factory stands in the box that the owner reads before a decision. The engine holds that list against the code that writes the lines.

## Interface

- `node main.js` serves the built page on both loopback addresses, as `http://factory.localhost:<port>`. It prints a line that begins with `Board ready: ` and ends on SIGINT or SIGTERM. Settings: `FACTORY_API_URL`, `FACTORY_TOKEN`, `FACTORY_PROJECT`, `FACTORY_BOARD_PORT` and `FACTORY_BOARD_ROOT`, a private folder.
- `factory-client.json` tells the engine's launcher the version of the board, how it is started and the contract it needs.
- `node main.js code` prints a new one-time code. It works once, for five minutes and five tries.
- `GET /` and the files of the page need no login. They hold nothing of the project.
- `POST /login` with `{"code"}` opens a session of 30 days. It needs two values: a cookie that no script can read, and a key that the page keeps for its own origin and sends along. A browser gives the cookie to every port of `factory.localhost`, so the cookie alone opens nothing. Only the page itself may send this request.
- `POST /logout` with `{}` ends only the session named by the cookie and key and clears the cookie. It has the same request checks as `/login`.
- `GET /data/projects` gives all projects of the factory and the requests to add or change one, under the rules of `/data/board`. The page asks every five seconds while the list is open, so a project added elsewhere appears by itself, and otherwise once a minute for the name. A text in it ends after 200 signs.
- Every other read and press is about the project in the header `X-Board-Project`, or without one about that of the settings. A project that the factory doesn't list gives 404.
- `GET /data/board` gives the newest items, the open approvals and whether each is critical, and how tickets start: by themselves or not, how many may be open, which are, and whether new starts are closed. If that can't be read within two seconds, the page doesn't say it. For an item whose agent is at work it adds what that agent said last, under the same limit. It needs a session. All tabs share an answer for 4 seconds, and one question at a time.
- `GET /data/approvals/<id>` gives one approval with its exact change, under the same rules. The change is sent only when its bytes have the digest that the approval names. At most 5,000 lines are sent, with the number of the others. `GET /data/whole/<id>` sends all of them.
- `GET /data/usage/<id>` gives the agent time and the tokens of one item, under the same rules. The page of an item asks when it opens and at each new step of the item, never for the list. If it gets no answer, only that line of the page says so.
- `GET /data/talk/<id>` gives what the owner told the agent of one item, and which agent is there to hear more. `GET /data/receipts/<id>` gives what became of one press.
- `POST /data/actions` carries out one press. `src/actions.ts` lists the only things it can be: approve, reject, send back, start, resume, cancel and instruct. About projects it can be add, stop and start. A stop or a start names its project, which has to be one that the factory lists, and the revision that was shown. What the client's own rule refuses never leaves the server, and the answer names the fields. It has the request checks of `/login` and needs a session, which is checked before anything of the request is read. A field that isn't known refuses the whole press. The answer is `done`, `accepted`, `refused` with a code, or `unknown` when the factory's answer got lost.
- `GET /data/reviews/<id>` gives what the last review of one item said, under the same rules. The page of an item asks at each new step once the item went on from a review. What the reviewer wrote stands there as a quotation and decides nothing.
- `GET /data/checkpoints/<id>` gives the visits of one item to its stages and the steps that its agents told in each, under the same rules. The page of an item asks when it opens, at each new step of the item, and every five seconds while its agent is at work and the page is in sight. What the board read of that item in the last six seconds is not asked for again. The last answer stays, and is then shown as old. Without any answer the page says nothing of steps.
- `GET /data/activity/<run>` gives the actions of the present turn of one run, under the same rules: which tool, when and how it ended, and no file name or command. When the factory passes it on, it also holds what the agent said in this turn, as the factory checked it for secrets. The page of a ticket asks once a second while its agent is at work and the page is in sight. All tabs together ask the factory once in that time. The words of the agent are private to the owner and prove nothing: they stand there as plain text, are in no address and no log, and the server forgets them a second after the last answer. In them a tab becomes two spaces, and the sign that only colours an emoji is left out.
- `GET /data/numbers` gives every start of a ticket with its end, its reason, how many stages it entered and what it cost, under the same rules. Only the page of numbers asks, once a minute while it is in sight, and all tabs share an answer for that long. It ends after the 500 newest starts and says so. What the numbers mean is in `src/page/numbers.ts`: a share stands beside its count, a cost is an estimate at list prices, and what has no price or can't be told is named and never counted as zero.
- `GET /data/queue` gives the tracker's tickets as the factory last read them, under the same rules, and `GET /data/queue/now` asks for a new answer. The factory alone decides when the tracker is asked: at most every ten minutes, or once a minute for `now`, for all tabs and programs together. A page out of sight asks nothing.
- Every text in an answer has its control, direction and invisible characters written out, line ends too.
- Nothing else is served. Another `Host` is refused, so a foreign name that points at this machine reaches nothing.

## Limit

The factory has no login yet that can only read. The one this server holds is the owner's, so whoever takes over the server's process could do what the owner can in the terminal: start and cancel work, and approve where no code is asked for. This code sends only the commands behind the ten presses. An approval that needs a one-time code, the answer to an agent's question and the report of a step outside the factory are not possible here. The login has a name of its own, `factory-board`, so it can be ended alone.

## State

`code.json` and `sessions.json` in `FACTORY_BOARD_ROOT`: digests of the present code and of the open sessions. `lock` keeps two changes of them apart. Whoever removes `sessions.json` signs out every browser.

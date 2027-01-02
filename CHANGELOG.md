# Changelog

## [0.14.0](https://github.com/accelerates-it/walde/compare/v0.13.0...v0.14.0) (2027-01-02)


### Features

* **agent-harness,agent-runtime,api,sdk,tools,docs:** Walde's agents open files through the file port, and their configs, registry and view strategies are gone ([#2259](https://github.com/accelerates-it/walde/issues/2259), 5 of 5) ([#2426](https://github.com/accelerates-it/walde/issues/2426)) ([52006a9](https://github.com/accelerates-it/walde/commit/52006a917ba9642507afea2dd8cd0e81bc62afdd))
* **api,cases,sdk,hub,em-api,em-sdk,em-cli,cdk,docs:** a tenant uploads at most 100 GB or 10,000 files a day into the shared buckets ([#2224](https://github.com/accelerates-it/walde/issues/2224), part 2, 1 of 2) ([#2467](https://github.com/accelerates-it/walde/issues/2467)) ([f074330](https://github.com/accelerates-it/walde/commit/f074330f712ad56572838ddf1074d6d38ee5de17))
* **api,cdk,em,sdk,cli,ux,hub,billing:** a business connects its own WhatsApp number and gives it to a stage ([#2087](https://github.com/accelerates-it/walde/issues/2087)) ([#2309](https://github.com/accelerates-it/walde/issues/2309)) ([c999aaa](https://github.com/accelerates-it/walde/commit/c999aaa6bfc216f4704e17d61a91b250acadde69))
* **api,cdk,sdk,cli,hub,docs,skills,qa:** a push sends its WhatsApp templates to Meta, and the hub and the CLI show what Meta said ([#2088](https://github.com/accelerates-it/walde/issues/2088), 3 of 3) ([#2439](https://github.com/accelerates-it/walde/issues/2439)) ([f951e35](https://github.com/accelerates-it/walde/commit/f951e35889d252487cf8cbc7fc771661dcbc8bae))
* **api,sdk,billing,workflows,cases,cdk,docs:** the workflows of a site, their versions, runs and costs are read through one API ([#2098](https://github.com/accelerates-it/walde/issues/2098)) ([#2410](https://github.com/accelerates-it/walde/issues/2410)) ([d549b60](https://github.com/accelerates-it/walde/commit/d549b600c49bc8e9287be8c215ba7c3891184b41))
* **api,sdk,cdk,billing,tests,docs:** a person's devices for notifications, and their delivery ([#2103](https://github.com/accelerates-it/walde/issues/2103), part 4a) ([#2557](https://github.com/accelerates-it/walde/issues/2557)) ([9a5cdee](https://github.com/accelerates-it/walde/commit/9a5cdeed1e7556bab496d158237aa231178da155))
* **api,sdk,cdk,docs:** people read their own record and change their name ([#2104](https://github.com/accelerates-it/walde/issues/2104), part 1) ([#2483](https://github.com/accelerates-it/walde/issues/2483)) ([0091895](https://github.com/accelerates-it/walde/commit/00918959daa5041f8ea5ac723fcd0530642e684f))
* **api,sdk,cdk,docs:** Stripe's events start the tasks of a site ([#2090](https://github.com/accelerates-it/walde/issues/2090), 3 of 5) ([#2516](https://github.com/accelerates-it/walde/issues/2516)) ([3841c5a](https://github.com/accelerates-it/walde/commit/3841c5a70d28096cd05e4c4c1bb1f7398990e6d8))
* **api,sdk,cli,cdk,docs,qa:** the owner of an account sets the default agent of a linked phone ([#2491](https://github.com/accelerates-it/walde/issues/2491)) ([#2545](https://github.com/accelerates-it/walde/issues/2545)) ([5acbedc](https://github.com/accelerates-it/walde/commit/5acbedc9a403ca62949b0ea24d81f04ff342bed5))
* **api,sdk,cli,hub,ux,cdk,docs,qa:** the owner of an account invites, changes and removes members ([#2099](https://github.com/accelerates-it/walde/issues/2099)) ([#2578](https://github.com/accelerates-it/walde/issues/2578)) ([bde6e57](https://github.com/accelerates-it/walde/commit/bde6e573d3309c9f502ae2fbf9dfd3bf4f08e354))
* **api,sdk,hub,cli,docs,qa:** the hub and `walde member` say that roles and permissions do not apply yet ([#2099](https://github.com/accelerates-it/walde/issues/2099)) ([#2645](https://github.com/accelerates-it/walde/issues/2645)) ([ae1e315](https://github.com/accelerates-it/walde/commit/ae1e3156fe2fe84f6371de5f623d6a71c158a75d))
* **hub,api,cdk,sdk,docs,qa:** Stripe accounts in the hub, hidden until code can use them ([#2089](https://github.com/accelerates-it/walde/issues/2089), 3 of 3) ([#2463](https://github.com/accelerates-it/walde/issues/2463)) ([b3fcc53](https://github.com/accelerates-it/walde/commit/b3fcc5390b9a6843ce66fc85c98824809256a1e8))
* **hub,cdk,sdk,ux,docs,qa:** the hub keeps a post while it is written, a session through its 30 days, and what it last read without a network ([#2103](https://github.com/accelerates-it/walde/issues/2103)) ([#2404](https://github.com/accelerates-it/walde/issues/2404)) ([26b2efe](https://github.com/accelerates-it/walde/commit/26b2efed8073a81994b2101550251cb3e241b6f1))
* **sdk,api,cases,agent-host,agent-harness,ws-protocol,cdk,docs:** the tools of a project open and make files, and Walde's own agents open Word, Excel and HEIC ([#2258](https://github.com/accelerates-it/walde/issues/2258)) ([#2408](https://github.com/accelerates-it/walde/issues/2408)) ([a8cc974](https://github.com/accelerates-it/walde/commit/a8cc9744dc154becaa66911cecc6b46422a03f1f))
* **sdk,api,cdk,billing,contracts,docs:** a task calls Stripe with Stripe's own client ([#2090](https://github.com/accelerates-it/walde/issues/2090), 2 of 5) ([#2511](https://github.com/accelerates-it/walde/issues/2511)) ([1278e50](https://github.com/accelerates-it/walde/commit/1278e5082bc45e0eb2724d3dcb180e108c11607a))
* **sdk,api,cdk,billing,docs,qa:** a tenant reads what each run of its agents used ([#2556](https://github.com/accelerates-it/walde/issues/2556)) ([#2575](https://github.com/accelerates-it/walde/issues/2575)) ([380d890](https://github.com/accelerates-it/walde/commit/380d890eb5b90735b03aebfdddda5deb77339e5b))
* **sdk,api,cdk,docs:** Meta reviews the WhatsApp templates of a site, and a task sends the approved ones ([#2088](https://github.com/accelerates-it/walde/issues/2088), 2 of 3) ([#2433](https://github.com/accelerates-it/walde/issues/2433)) ([aebeeaa](https://github.com/accelerates-it/walde/commit/aebeeaab3f5b4d43ad9467d0436b1d24a944579d))
* **sdk,api,cdk:** an application notifies Walde's staff ([#2486](https://github.com/accelerates-it/walde/issues/2486)) ([#2523](https://github.com/accelerates-it/walde/issues/2523)) ([8ac20f5](https://github.com/accelerates-it/walde/commit/8ac20f5365a8736298523b25c2ac24687f8c916b))
* **sdk,api,cli,cdk,docs:** a task receives the messages of a business's own WhatsApp number and answers them ([#2088](https://github.com/accelerates-it/walde/issues/2088), 1 of 3) ([#2420](https://github.com/accelerates-it/walde/issues/2420)) ([250c988](https://github.com/accelerates-it/walde/commit/250c9884f78edeb9f0f8a0206bcbdb000c9387fc))
* **sdk,api,cli,cdk,skills,docs:** the code of a site knows the address of its stage ([#2090](https://github.com/accelerates-it/walde/issues/2090), 1 of 5) ([#2510](https://github.com/accelerates-it/walde/issues/2510)) ([5f7bb44](https://github.com/accelerates-it/walde/commit/5f7bb44bff76d1305eb41674ff1847e77fbcc586))
* **sdk,api,cli,cdk,tools,docs:** a container of a pool holds 10 runs by default, each run gets at least 170 MB, and Beta takes pools ([#2209](https://github.com/accelerates-it/walde/issues/2209)) ([#2414](https://github.com/accelerates-it/walde/issues/2414)) ([731581f](https://github.com/accelerates-it/walde/commit/731581f75e925094528e36214f6e93e7034e1750))
* **sdk,api,cli,docs:** a task can subscribe to the WhatsApp message and status events ([#2088](https://github.com/accelerates-it/walde/issues/2088)) ([#2299](https://github.com/accelerates-it/walde/issues/2299)) ([2416f3e](https://github.com/accelerates-it/walde/commit/2416f3e6be0d71024739d3184fb84afeb23b14eb))
* **sdk,api,cli,docs:** WhatsApp templates in a project's code, in the deploy manifest 2027-01-11 ([#2088](https://github.com/accelerates-it/walde/issues/2088)) ([#2305](https://github.com/accelerates-it/walde/issues/2305)) ([5dfed53](https://github.com/accelerates-it/walde/commit/5dfed53f2e4380d1e190bf2eef6c726a7ba1be8b))
* **sdk,cli,api,cdk,agent-harness,docs:** a user of a user pool talks with an agent on WhatsApp and Telegram ([#2567](https://github.com/accelerates-it/walde/issues/2567)) ([#2591](https://github.com/accelerates-it/walde/issues/2591)) ([0599fc0](https://github.com/accelerates-it/walde/commit/0599fc016ee71ed3b8aaa3b8ddd3d649d6fa3583))
* **sdk,cli,api,em-api,cdk,docs:** a stage uses a Stripe account, in the SDK and the command line ([#2089](https://github.com/accelerates-it/walde/issues/2089), 2 of 3) ([#2462](https://github.com/accelerates-it/walde/issues/2462)) ([ea19510](https://github.com/accelerates-it/walde/commit/ea19510da0d5afe878a5e098e0bc03c0980b6654))
* **sdk,cli,contracts,docs:** walde dev calls Stripe with a test key and brings its events ([#2090](https://github.com/accelerates-it/walde/issues/2090), 4 of 5) ([#2518](https://github.com/accelerates-it/walde/issues/2518)) ([e3839f8](https://github.com/accelerates-it/walde/commit/e3839f8799b0ea39eb5ade775271678618f52085))


### Bug Fixes

* **api,sdk,cli,docs:** a project's first deploy never replaces what was already pushed to its site ([#2160](https://github.com/accelerates-it/walde/issues/2160)) ([#2298](https://github.com/accelerates-it/walde/issues/2298)) ([f5660a4](https://github.com/accelerates-it/walde/commit/f5660a4be7755adb4e62513bd758b6ad79762f21))
* **api,sdk,cli,hub,docs,qa:** the list of linked accounts names no agent of a project that the caller may not see ([#2534](https://github.com/accelerates-it/walde/issues/2534)) ([#2547](https://github.com/accelerates-it/walde/issues/2547)) ([ab858d1](https://github.com/accelerates-it/walde/commit/ab858d1ea0c8c3b7e698214bb6a4160cf7e0f66d))
* **api,sdk,docs:** a push that newly lets a handler publish waits until AppSync honours the right ([#2097](https://github.com/accelerates-it/walde/issues/2097)) ([#2303](https://github.com/accelerates-it/walde/issues/2303)) ([8ca59ae](https://github.com/accelerates-it/walde/commit/8ca59aea5e0277724e1d0eb7e7f72e060241ade8))
* **cli,sdk,docs:** the walde CLI says which address a stage uses, and why it has no token ([#2612](https://github.com/accelerates-it/walde/issues/2612), [#2613](https://github.com/accelerates-it/walde/issues/2613), [#2616](https://github.com/accelerates-it/walde/issues/2616), [#2617](https://github.com/accelerates-it/walde/issues/2617)) ([#2646](https://github.com/accelerates-it/walde/issues/2646)) ([97e1d63](https://github.com/accelerates-it/walde/commit/97e1d63e0b685d705863b33d18eda26190be6f9e))
* **cli,sdk,docs:** walde credentials refresh says when a new sign-in is needed, and a wait notices that the site was deleted ([#2619](https://github.com/accelerates-it/walde/issues/2619)) ([#2649](https://github.com/accelerates-it/walde/issues/2649)) ([ce3049d](https://github.com/accelerates-it/walde/commit/ce3049d4e496bf1e461a33f6373b5bff3980f2dc))
* locked installs, licence notices, own fonts in the hubs, clearer deploy failures, steadier tests ([#2485](https://github.com/accelerates-it/walde/issues/2485)) ([3d6dcf1](https://github.com/accelerates-it/walde/commit/3d6dcf15693cf74e7ba971f5105b1c67fd607492)), closes [#2136](https://github.com/accelerates-it/walde/issues/2136) [#2170](https://github.com/accelerates-it/walde/issues/2170) [#2324](https://github.com/accelerates-it/walde/issues/2324) [#2337](https://github.com/accelerates-it/walde/issues/2337) [#2471](https://github.com/accelerates-it/walde/issues/2471) [#2473](https://github.com/accelerates-it/walde/issues/2473)
* **sdk,cli,api,cdk,docs:** a first deploy replaces the starter an earlier one left, finds its first task before it starts another, and records one that has stopped ([#2311](https://github.com/accelerates-it/walde/issues/2311)) ([#2389](https://github.com/accelerates-it/walde/issues/2389)) ([0bf26c2](https://github.com/accelerates-it/walde/commit/0bf26c2389285606b571e4458f3139630346fea9))
* **sdk,cli,docs:** a push publishes the whole built folder, and fails and names the files that did not arrive ([#2300](https://github.com/accelerates-it/walde/issues/2300), [#2314](https://github.com/accelerates-it/walde/issues/2314)) ([#2310](https://github.com/accelerates-it/walde/issues/2310)) ([88a0ed4](https://github.com/accelerates-it/walde/commit/88a0ed4665c1d3ab059aa9d36fc68cf326129e0b))
* **sdk,cli,skills,docs:** a link in the built UI folder is judged by its target, so none publishes a private file or one from outside the workspace ([#2329](https://github.com/accelerates-it/walde/issues/2329)) ([#2373](https://github.com/accelerates-it/walde/issues/2373)) ([d9cf022](https://github.com/accelerates-it/walde/commit/d9cf02283c36c5b03346889fcebca7fa089b3496))

## [0.13.0](https://github.com/accelerates-it/walde/compare/v0.12.1...v0.13.0) (2026-12-28)


### Features

* **agent-harness,agent-host,sdk,api,gateway:** one composition for every agent, and what its model can do ([#2257](https://github.com/accelerates-it/walde/issues/2257)) ([#2291](https://github.com/accelerates-it/walde/issues/2291)) ([1ed3c15](https://github.com/accelerates-it/walde/commit/1ed3c15f0a2423cf6673c17790d6600c4e82fe8f))
* **agent-harness,agent-host:** the agent of a step lists and opens the files of its case ([#2258](https://github.com/accelerates-it/walde/issues/2258), release 1) ([#2306](https://github.com/accelerates-it/walde/issues/2306)) ([3ff4812](https://github.com/accelerates-it/walde/commit/3ff4812024fd5640ccc302dd1edbd873f9da9297))

## [0.12.1](https://github.com/accelerates-it/walde/compare/v0.12.0...v0.12.1) (2026-12-27)


### Bug Fixes

* **cli,sdk,skills,docs,pipeline:** the examples use an invented company, and Alpha's leak guard allows the proof tenant ([#2211](https://github.com/accelerates-it/walde/issues/2211), [#2208](https://github.com/accelerates-it/walde/issues/2208)) ([#2232](https://github.com/accelerates-it/walde/issues/2232)) ([bd12ad5](https://github.com/accelerates-it/walde/commit/bd12ad5ef5eeda11b67e0c8147c612b09c2d12e4))
* **cli,sdk,vue,ws-protocol,tools,docs:** no public package ships tests, and a check refuses the name of a known customer ([#2211](https://github.com/accelerates-it/walde/issues/2211)) ([#2292](https://github.com/accelerates-it/walde/issues/2292)) ([ea06cef](https://github.com/accelerates-it/walde/commit/ea06cefe06d191c7a916a35770a966ff2585239b))
* **sdk,docs,skills,qa:** the push accepts an agent whose chat needs a bound value ([#2216](https://github.com/accelerates-it/walde/issues/2216)) ([#2335](https://github.com/accelerates-it/walde/issues/2335)) ([788c944](https://github.com/accelerates-it/walde/commit/788c944ea8fa38bb1ec8fdaeafca0bcacb09c992))
* **sdk,skills,docs:** store.get() always answers the latest value ([#1957](https://github.com/accelerates-it/walde/issues/1957)) ([#2289](https://github.com/accelerates-it/walde/issues/2289)) ([4ba975d](https://github.com/accelerates-it/walde/commit/4ba975d7592108ea5852b2ac8c1e722372ef6d95))

## [0.12.0](https://github.com/accelerates-it/walde/compare/v0.11.0...v0.12.0) (2026-12-26)


### Features

* **sdk,api,cdk,cli,workflows,cases,docs:** container jobs, connectors, agent definitions, workflow definitions and case categories ([#2024](https://github.com/accelerates-it/walde/issues/2024), [#2033](https://github.com/accelerates-it/walde/issues/2033), [#2048](https://github.com/accelerates-it/walde/issues/2048), [#2049](https://github.com/accelerates-it/walde/issues/2049), [#2051](https://github.com/accelerates-it/walde/issues/2051) to [#2053](https://github.com/accelerates-it/walde/issues/2053), [#2068](https://github.com/accelerates-it/walde/issues/2068), [#2069](https://github.com/accelerates-it/walde/issues/2069)) ([#2114](https://github.com/accelerates-it/walde/issues/2114)) ([91957c2](https://github.com/accelerates-it/walde/commit/91957c286498944123a34b19ee1e57f9427c3baf))
* **sdk,api,cdk,cli,workflows,cases,hub,docs:** the workflow engine, a tenant's own agents, connector permissions and the case API ([#2025](https://github.com/accelerates-it/walde/issues/2025) to [#2029](https://github.com/accelerates-it/walde/issues/2029), [#2034](https://github.com/accelerates-it/walde/issues/2034) to [#2041](https://github.com/accelerates-it/walde/issues/2041), [#2046](https://github.com/accelerates-it/walde/issues/2046), [#2048](https://github.com/accelerates-it/walde/issues/2048), [#2050](https://github.com/accelerates-it/walde/issues/2050), [#2053](https://github.com/accelerates-it/walde/issues/2053) to [#2058](https://github.com/accelerates-it/walde/issues/2058), [#2060](https://github.com/accelerates-it/walde/issues/2060), [#2072](https://github.com/accelerates-it/walde/issues/2072), [#2073](https://github.com/accelerates-it/walde/issues/2073)) ([#2143](https://github.com/accelerates-it/walde/issues/2143)) ([8e35700](https://github.com/accelerates-it/walde/commit/8e357007701b08ed7e1b9110809b99ade8d20b93))
* **workflows,cases,agents,api,cdk,ws-protocol,sdk,hub,cli,em,docs:** a person starts a workflow in the hub and corrects a running request on the phone, a case shows its questions, a conversation shows to its own person alone, and the logs of a deleted site go with it ([#2061](https://github.com/accelerates-it/walde/issues/2061), [#2072](https://github.com/accelerates-it/walde/issues/2072), [#2076](https://github.com/accelerates-it/walde/issues/2076), [#2126](https://github.com/accelerates-it/walde/issues/2126), [#2150](https://github.com/accelerates-it/walde/issues/2150), [#2162](https://github.com/accelerates-it/walde/issues/2162), [#2171](https://github.com/accelerates-it/walde/issues/2171), [#2173](https://github.com/accelerates-it/walde/issues/2173), [#2174](https://github.com/accelerates-it/walde/issues/2174), [#2177](https://github.com/accelerates-it/walde/issues/2177)) ([#2184](https://github.com/accelerates-it/walde/issues/2184)) ([57c40d4](https://github.com/accelerates-it/walde/commit/57c40d4a41b13e134d6811e6eabef16debd19064))
* **workflows,cases,sdk,api,cdk,hub,cli,em,docs:** people answer a workflow, runs can be paused and restored, and the page of a case ([#2061](https://github.com/accelerates-it/walde/issues/2061), [#2062](https://github.com/accelerates-it/walde/issues/2062), [#2076](https://github.com/accelerates-it/walde/issues/2076), [#2074](https://github.com/accelerates-it/walde/issues/2074), [#2077](https://github.com/accelerates-it/walde/issues/2077), [#2065](https://github.com/accelerates-it/walde/issues/2065), [#2119](https://github.com/accelerates-it/walde/issues/2119)) ([#2163](https://github.com/accelerates-it/walde/issues/2163)) ([008b91d](https://github.com/accelerates-it/walde/commit/008b91da172f84b32767abc04f34654e6be0ac21))
* **workflows,cases,sdk,api,cdk,hub,cli,em,docs:** Walde's agent starts a workflow for a person, versions can be blocked, cases can be deleted, and `walde dev` runs workflows ([#2063](https://github.com/accelerates-it/walde/issues/2063), [#2064](https://github.com/accelerates-it/walde/issues/2064), [#2065](https://github.com/accelerates-it/walde/issues/2065), [#2066](https://github.com/accelerates-it/walde/issues/2066), [#2074](https://github.com/accelerates-it/walde/issues/2074), [#2076](https://github.com/accelerates-it/walde/issues/2076), [#2077](https://github.com/accelerates-it/walde/issues/2077), [#2118](https://github.com/accelerates-it/walde/issues/2118), [#2126](https://github.com/accelerates-it/walde/issues/2126), [#2128](https://github.com/accelerates-it/walde/issues/2128), [#2161](https://github.com/accelerates-it/walde/issues/2161)) ([#2172](https://github.com/accelerates-it/walde/issues/2172)) ([f829bf3](https://github.com/accelerates-it/walde/commit/f829bf3cfcd6fccd0d96f9dae9c9f54dd1d82dfe))
* **workflows,sdk,api,cdk,hub,cli,docs:** steps that wait, newer versions for running runs, posts to a case, and the list of cases ([#2059](https://github.com/accelerates-it/walde/issues/2059), [#2063](https://github.com/accelerates-it/walde/issues/2063), [#2071](https://github.com/accelerates-it/walde/issues/2071), [#2075](https://github.com/accelerates-it/walde/issues/2075), [#2127](https://github.com/accelerates-it/walde/issues/2127), [#2056](https://github.com/accelerates-it/walde/issues/2056), [#2062](https://github.com/accelerates-it/walde/issues/2062), [#2060](https://github.com/accelerates-it/walde/issues/2060)) ([#2147](https://github.com/accelerates-it/walde/issues/2147)) ([9929f54](https://github.com/accelerates-it/walde/commit/9929f54451e72624bf39dd84def1154262d84fc4))

## [0.11.0](https://github.com/accelerates-it/walde/compare/v0.10.0...v0.11.0) (2026-12-24)


### Features

* **sdk,api,cdk,cli,billing,hub,cases,docs:** the runtime, cost and case groundwork of agentic workflows ([#2021](https://github.com/accelerates-it/walde/issues/2021) to [#2023](https://github.com/accelerates-it/walde/issues/2023), [#2031](https://github.com/accelerates-it/walde/issues/2031), [#2032](https://github.com/accelerates-it/walde/issues/2032), [#2042](https://github.com/accelerates-it/walde/issues/2042) to [#2047](https://github.com/accelerates-it/walde/issues/2047), [#2067](https://github.com/accelerates-it/walde/issues/2067), [#2068](https://github.com/accelerates-it/walde/issues/2068), [#2070](https://github.com/accelerates-it/walde/issues/2070), [#2078](https://github.com/accelerates-it/walde/issues/2078)) ([#2101](https://github.com/accelerates-it/walde/issues/2101)) ([6fb0d2f](https://github.com/accelerates-it/walde/commit/6fb0d2f9c52571d69f8db5ca9528e8147b145a07))
* **sdk,api,cdk,cli,vue,billing,docs:** a page receives a site's messages live through feeds ([#1963](https://github.com/accelerates-it/walde/issues/1963), [#1964](https://github.com/accelerates-it/walde/issues/1964), [#1965](https://github.com/accelerates-it/walde/issues/1965)) ([#2086](https://github.com/accelerates-it/walde/issues/2086)) ([6a3890e](https://github.com/accelerates-it/walde/commit/6a3890ea72f7c4f3bb103c630df897c291823c92))


### Bug Fixes

* **api,em-api,cdk:** staff operations and linked phones go by the user of the registry ([#2120](https://github.com/accelerates-it/walde/issues/2120)) ([8de26fa](https://github.com/accelerates-it/walde/commit/8de26fa10b18e8b7c5bfdc5bdb742b1b4003304c))
* **sdk,docs:** a project on an older SDK can push its cloud code again ([#2124](https://github.com/accelerates-it/walde/issues/2124)) ([5bc85b0](https://github.com/accelerates-it/walde/commit/5bc85b0e647ee6dd23c2efc84476fe9291b31fb2))

## [0.10.0](https://github.com/accelerates-it/walde/compare/v0.9.1...v0.10.0) (2026-12-23)


### Features

* GitHub integration (2/2): GitHub sync ([#1952](https://github.com/accelerates-it/walde/issues/1952)) ([8203bae](https://github.com/accelerates-it/walde/commit/8203bae8443ab4001bc4164577f3efda9f783f6b))
* **hub,ux,api,sdk:** hub UX — shared components, navigation, Inbox and Needs you ([#1996](https://github.com/accelerates-it/walde/issues/1996)) ([f956719](https://github.com/accelerates-it/walde/commit/f9567193aea48ff7a4a0a6feed117e66ba00e78a))


### Bug Fixes

* **api,cdk,sdk,cli,docs:** a cloud code deploy that runs out of time records why, has twice the time, and creates its stores four at a time ([#1972](https://github.com/accelerates-it/walde/issues/1972)) ([52f2f6c](https://github.com/accelerates-it/walde/commit/52f2f6c01dc9833392a0a8ff3a5e833309bdc774))
* **api,sdk,cli,docs:** a value saved while a cloud deploy runs reaches the task Lambdas before the deploy ends ([#1953](https://github.com/accelerates-it/walde/issues/1953)) ([#1954](https://github.com/accelerates-it/walde/issues/1954)) ([9cd5905](https://github.com/accelerates-it/walde/commit/9cd5905c51a6abf06cae510a87a89debfd9c83f0))
* **sdk,cli,docs:** warn about required environment entries without a value after every deploy, and answer misconfigured tasks with the code misconfigured ([#1947](https://github.com/accelerates-it/walde/issues/1947)) ([b36a5c0](https://github.com/accelerates-it/walde/commit/b36a5c0573c9ff7ae2d0ac743e0c65d2df322909)), closes [#1942](https://github.com/accelerates-it/walde/issues/1942)
* **sdk,docs:** a deployed .webmanifest, font, WebP image or module script is served with its own content type ([#1970](https://github.com/accelerates-it/walde/issues/1970)) ([54b0f31](https://github.com/accelerates-it/walde/commit/54b0f3191e7ea7f5f509e38c60d94a63a8383ea8))
* **sdk,docs:** offline is a WaldeNetworkError, no call goes out without its token, and signOut always clears the session ([#1977](https://github.com/accelerates-it/walde/issues/1977)) ([c4e26b2](https://github.com/accelerates-it/walde/commit/c4e26b2fa082be6cd287ddbba8b9c24bbc7b2f56)), closes [#1959](https://github.com/accelerates-it/walde/issues/1959)
* **sdk,em-cli,docs:** only a missing credentials file is reported as not found ([#1967](https://github.com/accelerates-it/walde/issues/1967)) ([02f48d6](https://github.com/accelerates-it/walde/commit/02f48d6baf0f67f18fcfddd8ff83452614fcfec3))
* **sdk:** the cloud descriptor runner takes its temporary root, and its test reads only that root ([#1968](https://github.com/accelerates-it/walde/issues/1968)) ([a069921](https://github.com/accelerates-it/walde/commit/a069921ddf10c1ed0c88aa0157fb4535708e237b))

## [0.9.1](https://github.com/accelerates-it/walde/compare/v0.9.0...v0.9.1) (2026-12-21)


### Bug Fixes

* **release:** the release PR lifts every lagging linked package to the group version, and a guard fails any drift ([#1927](https://github.com/accelerates-it/walde/issues/1927)) ([9433b0a](https://github.com/accelerates-it/walde/commit/9433b0a3956acd97b47af8298661367a2889fe62))

## [0.9.0](https://github.com/accelerates-it/walde/compare/v0.8.0...v0.9.0) (2026-12-21)


### Features

* **billing:** integrate Stripe billing (specs 01-05) ([#1893](https://github.com/accelerates-it/walde/issues/1893)) ([f614513](https://github.com/accelerates-it/walde/commit/f614513ec45da7442b004d03347e460403ac1efe))
* **files:** native file storage: private stores, uploads and public files, developer tools ([#1855](https://github.com/accelerates-it/walde/issues/1855), [#1853](https://github.com/accelerates-it/walde/issues/1853), [#1854](https://github.com/accelerates-it/walde/issues/1854)) ([06c97fc](https://github.com/accelerates-it/walde/commit/06c97fced975331b98087634e883f77341f039fc))
* **files:** private file stores in handlers (issue [#1855](https://github.com/accelerates-it/walde/issues/1855), file storage part 1 of 3) ([715b112](https://github.com/accelerates-it/walde/commit/715b1120ea8e4606791cf00a3142a882b5b0a2c9))
* **files:** uploads, public file stores, and file developer tools (issues [#1853](https://github.com/accelerates-it/walde/issues/1853) and [#1854](https://github.com/accelerates-it/walde/issues/1854), file storage parts 2 and 3 of 3) ([19626b4](https://github.com/accelerates-it/walde/commit/19626b4a9aa8bb288e64487d37c368957d4cfd5f))
* scheduled and event-driven Task execution — schedule and event triggers, their alarms, telemetry and staff operations (issues [#1737](https://github.com/accelerates-it/walde/issues/1737) to [#1740](https://github.com/accelerates-it/walde/issues/1740)) ([2696c08](https://github.com/accelerates-it/walde/commit/2696c08b60de1e13c25969ff64248a61f4cad35f))
* walgit git hosting — provider-neutral git ports, Walde compute instance, walgit host, CodeCommit migration ([#1849](https://github.com/accelerates-it/walde/issues/1849)) ([bdb9c62](https://github.com/accelerates-it/walde/commit/bdb9c62338fbfaa6ee881834fcf65c7a8caa5a45))


### Bug Fixes

* **sdk,docs:** MakeWalde's auth() and cloud() share the session in Node, and MakeWalde accepts an authStorage ([#1899](https://github.com/accelerates-it/walde/issues/1899)) ([6e4460d](https://github.com/accelerates-it/walde/commit/6e4460d8e19b779d0151a6f6756a2a49e01e0ce1)), closes [#1881](https://github.com/accelerates-it/walde/issues/1881)
* **sdk,docs:** the cloud API call keeps the envelope's errorId and metadata on a failure ([#1882](https://github.com/accelerates-it/walde/issues/1882)) ([#1897](https://github.com/accelerates-it/walde/issues/1897)) ([2870e71](https://github.com/accelerates-it/walde/commit/2870e7176936c7e06de0e4b619dea4dbc426fe26))
* **sdk,skills,docs:** a WaldeCloud with more grants or capabilities is assignable to a narrower WaldeCloud ([#1880](https://github.com/accelerates-it/walde/issues/1880)) ([#1900](https://github.com/accelerates-it/walde/issues/1900)) ([0890f38](https://github.com/accelerates-it/walde/commit/0890f3809b3f1f3e2df308b6ac20105b15fb5bb3))
* **sdk,skills,docs:** every UI registry renderer imports the cloud sources through ../../../cloud/src, and repairs the imports older releases wrote ([#1879](https://github.com/accelerates-it/walde/issues/1879)) ([#1898](https://github.com/accelerates-it/walde/issues/1898)) ([1ea7b20](https://github.com/accelerates-it/walde/commit/1ea7b20c26ba2825d03fe64c6b832abc7fd42213))
* **sdk:** Cloud API calls accept their input deeply readonly ([#1884](https://github.com/accelerates-it/walde/issues/1884)) ([#1901](https://github.com/accelerates-it/walde/issues/1901)) ([717a0e9](https://github.com/accelerates-it/walde/commit/717a0e9af6f692377773bb1e1ac164bdfb88f891))

## [0.8.0](https://github.com/accelerates-it/walde/compare/v0.7.0...v0.8.0) (2026-12-18)


### Features

* publish dev prereleases on every pipeline run and pin deployed clients to them ([#1841](https://github.com/accelerates-it/walde/issues/1841)) ([f9f449b](https://github.com/accelerates-it/walde/commit/f9f449bb2c5a8b0ead72a3cba57570202b717a3d))


### Bug Fixes

* **contracts,sdk,api,docs:** the pipeline stops waiting on a DynamoDB index build, and a building index answers the not-ready error the SDK reads (pipeline 583ea03d) ([#1839](https://github.com/accelerates-it/walde/issues/1839)) ([17b8009](https://github.com/accelerates-it/walde/commit/17b80095b86abe4b1727b8d4bff6f98c6dce6541))

## [0.7.0](https://github.com/accelerates-it/walde/compare/v0.6.0...v0.7.0) (2026-12-17)


### Features

* Walde Ledger — store extensions, chart of accounts, ledger (spec issues/2026-12-17-walde-ledger) ([#1833](https://github.com/accelerates-it/walde/issues/1833)) ([9f21b45](https://github.com/accelerates-it/walde/commit/9f21b45a45e8e350e632278a0cb0d3a3a0eaef00))

## [0.6.0](https://github.com/accelerates-it/walde/compare/v0.5.0...v0.6.0) (2026-12-17)


### Features

* **api,api-common,em-api,sdk,cli,cdk,em-hub,contracts,integ,docs:** customers and the em-hub look up the log line behind a cloud-code error id ([#1783](https://github.com/accelerates-it/walde/issues/1783)) ([#1797](https://github.com/accelerates-it/walde/issues/1797)) ([d2097d8](https://github.com/accelerates-it/walde/commit/d2097d8eeb588a4c58b9143b8630abd83c91c44d))
* **api,sdk,cli,hub,cdk,docs:** deploy history per environment with restore and deploy ([#1817](https://github.com/accelerates-it/walde/issues/1817)) ([0373b9b](https://github.com/accelerates-it/walde/commit/0373b9b2be52fcffc39ea1a853d5b75f39521ba4))
* list a site's cloud code deploys, read one's outcome, and show what it changed ([#1784](https://github.com/accelerates-it/walde/issues/1784)) ([#1798](https://github.com/accelerates-it/walde/issues/1798)) ([61f8510](https://github.com/accelerates-it/walde/commit/61f85101b6304a744ea0ff8385fce62e40eb9dcf))
* **sdk,api,cli,vue,docs:** presets and Google sign-in for user pools ([#1818](https://github.com/accelerates-it/walde/issues/1818)) ([ba82625](https://github.com/accelerates-it/walde/commit/ba826258c25e81c580fa370d3122b9a295fb6ed2))


### Bug Fixes

* **cli,api,sdk,cdk,docs:** pushes wait for the cloud code deploy's outcome and fail when refused; concurrent deploys queue ([#1747](https://github.com/accelerates-it/walde/issues/1747), [#1751](https://github.com/accelerates-it/walde/issues/1751)) ([#1778](https://github.com/accelerates-it/walde/issues/1778)) ([0c017ff](https://github.com/accelerates-it/walde/commit/0c017ff70b66f5732c1db9f4e0ec59b346f9d9ae))
* **cli,sdk,api,skills,docs:** a workspace from walde init builds and pushes as the getting-started guide says ([#1750](https://github.com/accelerates-it/walde/issues/1750), [#1743](https://github.com/accelerates-it/walde/issues/1743), [#1756](https://github.com/accelerates-it/walde/issues/1756)) ([#1773](https://github.com/accelerates-it/walde/issues/1773)) ([e86e848](https://github.com/accelerates-it/walde/commit/e86e84816b08ad2bab580200f3db404783cdb7b6))
* **cli,sdk,skills,docs:** failing CLI commands exit non-zero with a clear message, and confirmations refuse to run without a terminal ([#1774](https://github.com/accelerates-it/walde/issues/1774)) ([059d3cc](https://github.com/accelerates-it/walde/commit/059d3cce2ca3ebc1e520512a2bf871e923165cff))
* **sdk,api,cdk:** refuse reserved ping/sping task routes; no-store on gateway refusals ([#1763](https://github.com/accelerates-it/walde/issues/1763), [#1766](https://github.com/accelerates-it/walde/issues/1766)) ([#1772](https://github.com/accelerates-it/walde/issues/1772)) ([daa642a](https://github.com/accelerates-it/walde/commit/daa642aa899c850ae34ef4cfb68a014a7e07cd3a))
* **sdk,em-api,em-sdk,em-cli,cdk,docs:** a task 500 no longer leaks the thrown error; it carries an error id staff look up with em site error ([#1752](https://github.com/accelerates-it/walde/issues/1752)) ([#1768](https://github.com/accelerates-it/walde/issues/1768)) ([ddf33bb](https://github.com/accelerates-it/walde/commit/ddf33bb57f7642c8409a47106f5a968b6cc99edd))


### Performance Improvements

* **api,sdk,contracts:** faster cloud code push bundling, gzip upload, and a deploy that skips unchanged functions ([#1799](https://github.com/accelerates-it/walde/issues/1799)) ([#1800](https://github.com/accelerates-it/walde/issues/1800)) ([5d36809](https://github.com/accelerates-it/walde/commit/5d3680900ce3fcd6f263d82559445084d511c206))

## [0.5.0](https://github.com/accelerates-it/walde/compare/v0.4.0...v0.5.0) (2026-12-15)


### Features

* **api,cdk,sdk,cli,agent-harness,skills:** Walde stores — the native document store: one table per store, access per handler, a schema version per document (spec issues/2026-12-05-walde-store) ([#1694](https://github.com/accelerates-it/walde/issues/1694)) ([efafbc5](https://github.com/accelerates-it/walde/commit/efafbc52ecc478fb58e29e7c05c7499e9b458aea))
* **api,sdk,cli,hub,cdk,em-api:** store browser across hub, CLI, and admin SDK ([#1699](https://github.com/accelerates-it/walde/issues/1699)) ([b584742](https://github.com/accelerates-it/walde/commit/b5847427d459e1d2ce5e24c5bdd87cf2eb445985))
* code-seeded prices (rate card, coverage guards, open allowances, em-hub pricing, cost audit) ([#1719](https://github.com/accelerates-it/walde/issues/1719)) ([a5c902d](https://github.com/accelerates-it/walde/commit/a5c902d8aa0c9914d81daa6c748159bcd732a20d))
* **sdk,api,cli,hub,agent-harness,skills,cdk,docs:** unified Task abstraction (spec issues/2026-12-13-unified-task-abstraction) ([#1712](https://github.com/accelerates-it/walde/issues/1712)) ([5ef7b65](https://github.com/accelerates-it/walde/commit/5ef7b65c88708fa36bb93db542cb5488de2f9f08)), closes [#1701](https://github.com/accelerates-it/walde/issues/1701)
* **sdk:** the asset chain answers a PDF's preview renditions — walde.asset(source).previews() and .preview({ box }) build the addresses from the configured site origin with no I/O, walde.assets() reads the asset manifest with each entry's preview state, and the node admin asset chain gains the same two accessors (spec issues/2026-12-03-pdf-preview-auto-generation, part 5 of [#1635](https://github.com/accelerates-it/walde/issues/1635), [#1641](https://github.com/accelerates-it/walde/issues/1641)) ([#1673](https://github.com/accelerates-it/walde/issues/1673)) ([e0c23ea](https://github.com/accelerates-it/walde/commit/e0c23eab4f6a1ab3429c5741c0e90a2253bcc15e))
* site environment variables and secrets ([#1700](https://github.com/accelerates-it/walde/issues/1700)) ([f0545cb](https://github.com/accelerates-it/walde/commit/f0545cb380b11e8b3f8536dea0e171122139ff38))
* Walde user pools (spec issues/2026-12-12-walde-user-pools, parts 1-6) ([#1721](https://github.com/accelerates-it/walde/issues/1721)) ([511ac15](https://github.com/accelerates-it/walde/commit/511ac15701babacfe2eaa2d8b1ac654d90b36a08))


### Bug Fixes

* **release:** the Release workflow accepts a release cut on a commit main contains, and can be dispatched by hand on the tag ([82ac15d](https://github.com/accelerates-it/walde/commit/82ac15dd5bb0c06384bbb197e6f8c99241ba58a7))
* **sdk:** the built-in default configuration is Gamma's — the endpoints and Cognito values of the environment customers are onboarded into, replacing production's, which no longer answer (spec issues/2026-12-05-retire-prod-environment) ([#1659](https://github.com/accelerates-it/walde/issues/1659)) ([9557a25](https://github.com/accelerates-it/walde/commit/9557a257eec82ee22882573cbd4f1d0f7d8649df))

## [0.4.0](https://github.com/accelerates-it/walde/compare/v0.3.2...v0.4.0) (2026-12-02)


### Features

* agent chat session recovery — run-token refresh, wait-boundary idle recycling, and busy-restart activation ([#1401](https://github.com/accelerates-it/walde/issues/1401)) ([#1405](https://github.com/accelerates-it/walde/issues/1405)) ([f422049](https://github.com/accelerates-it/walde/commit/f422049f9c1cc15cdfc0722c3f7b15118751dea0))
* agent hardening and platform-side content/assets ([#1349](https://github.com/accelerates-it/walde/issues/1349)) ([#1353](https://github.com/accelerates-it/walde/issues/1353)) ([2578758](https://github.com/accelerates-it/walde/commit/25787583c489c099e9ace2e3517ec974d5c8c4ef))
* agent-writable brief-asset source — the PM attaches any local file to a brief ([#1339](https://github.com/accelerates-it/walde/issues/1339)) ([#1343](https://github.com/accelerates-it/walde/issues/1343)) ([645b286](https://github.com/accelerates-it/walde/commit/645b2869c59f78e74609ed6f0831dde8514136b5))
* **agents:** agent session context — tenant/user profiles, profile editing, channel awareness ([#1428](https://github.com/accelerates-it/walde/issues/1428)) ([9c7728e](https://github.com/accelerates-it/walde/commit/9c7728e64681d14401c9bb7408333df15152f1c1))
* **api, sdk, cli, hub:** reference and select field types, the reference index, the content manifest v2, and `walde content push-custom` — a validated relation between posts, a picker in the hub, and a manifest a frontend computes "children of" from (spec issues/2026-12-01-reference-fields, [#1615](https://github.com/accelerates-it/walde/issues/1615)) ([#1619](https://github.com/accelerates-it/walde/issues/1619)) ([c5399f1](https://github.com/accelerates-it/walde/commit/c5399f1471a2fc9f17154fd52f6c1094ef15a601))
* **api, sdk, hub, cli:** the site primary language (`defaultLocale`) — a declared language per site, a provisioning-free way to set it, and a content editor that stops failing silently (spec issues/2026-12-01-site-default-locale, [#1612](https://github.com/accelerates-it/walde/issues/1612)) ([#1614](https://github.com/accelerates-it/walde/issues/1614)) ([f713082](https://github.com/accelerates-it/walde/commit/f713082fa1d5cbfc14000cce8e4b9215904b51f7))
* **api:** remove the Lambda-based agents — filing moves into the conversation (spec [#1275](https://github.com/accelerates-it/walde/issues/1275)) ([21fac82](https://github.com/accelerates-it/walde/commit/21fac820b0f333ac36aea62ac2d54892480dda9b))
* **api:** remove the Lambda-based agents — filing moves into the conversation (spec [#1275](https://github.com/accelerates-it/walde/issues/1275)) ([ea794c1](https://github.com/accelerates-it/walde/commit/ea794c17bc741385ef954b31eb388eee46b443f6))
* **billing,api,cdk,sdk,hub,ux:** plans with included usage and metered overage — the billing core (specs 01–05) and the hub Usage dashboard (spec 06) ([d0bcb5e](https://github.com/accelerates-it/walde/commit/d0bcb5e69fb698a93135c871dde1c384b2c1632e))
* brief comments and lifecycle UX, the INTENT_READY finalization gate, and gameday fixes ([#1394](https://github.com/accelerates-it/walde/issues/1394)) ([79133cb](https://github.com/accelerates-it/walde/commit/79133cb6c84a3a6a5ecc994ac65c2fe54b9b9635))
* brief progress header series — todos backend, todo tool, live header, pending-click feedback ([#1340](https://github.com/accelerates-it/walde/issues/1340)) ([95d6a54](https://github.com/accelerates-it/walde/commit/95d6a54cb50f299369c39f55ae7d8af15f230b7d))
* **channels:** the Channel construct and the Telegram channel (spec issues/2026-10-25-channels-telegram) ([#1425](https://github.com/accelerates-it/walde/issues/1425)) ([3a74e60](https://github.com/accelerates-it/walde/commit/3a74e601e623915fe538ae331f4232d66e172ed8))
* **channels:** the WhatsApp channel — webhook ingress, session-window store, registry egress, em ops (spec issues/2026-10-31-whatsapp-01-channel, [#1451](https://github.com/accelerates-it/walde/issues/1451)) ([#1465](https://github.com/accelerates-it/walde/issues/1465)) ([6b2adbc](https://github.com/accelerates-it/walde/commit/6b2adbc1e93a64c067484674934f0bf398f189cf))
* **content:** soft delete and restore for posts, and three content-editor fixes ([5ea369f](https://github.com/accelerates-it/walde/commit/5ea369f6758fdbaffec06610a7c0883b2ee4f998))
* **content:** soft delete and restore for posts, plus three content-editor fixes ([5ebadfe](https://github.com/accelerates-it/walde/commit/5ebadfe72f65106f5022a017a234bad257928a8e))
* estimate view language, module grid tiers, single-value financials, and skill extensions (spec issues/2026-10-29-estimate-view-improvements) ([#1445](https://github.com/accelerates-it/walde/issues/1445)) ([15d0781](https://github.com/accelerates-it/walde/commit/15d0781d71ed71c5e34fc9a1b1e55719ad17ef18))
* **estimates:** the estimate entity and the brief composition refactor ([#1414](https://github.com/accelerates-it/walde/issues/1414)) ([2e4a723](https://github.com/accelerates-it/walde/commit/2e4a723d20557b624e380a57eddbe5df67da543f))
* external-channel message quoting — the index, the note, and conversation_read (external-quotes spec) ([#1587](https://github.com/accelerates-it/walde/issues/1587)) ([849c971](https://github.com/accelerates-it/walde/commit/849c9710ac8c7cf41541f7c76a1c9f24bf9a5568))
* gateway timeout resilience and the continuable Brief lifecycle ([#1347](https://github.com/accelerates-it/walde/issues/1347)) ([#1350](https://github.com/accelerates-it/walde/issues/1350)) ([66acf56](https://github.com/accelerates-it/walde/commit/66acf56e7b09f106602b51abf04e9aa5b63ea48b))
* **gateway:** replace the NLB endpoint with platform service discovery ([#1249](https://github.com/accelerates-it/walde/issues/1249)) ([369c72c](https://github.com/accelerates-it/walde/commit/369c72c834daf3d7c2f9bebe5c0be418b2aac472))
* **hub,sdk:** service worker 02 — workspace preloading, cache invalidation, live briefs sidebar ([#1324](https://github.com/accelerates-it/walde/issues/1324)) ([978cd40](https://github.com/accelerates-it/walde/commit/978cd40286f7b2be8b89e1d1c5fc1d3ee2c3eb2b))
* **hub:** create projects from the hub with a guided provisioning flow ([#1240](https://github.com/accelerates-it/walde/issues/1240)) ([#1242](https://github.com/accelerates-it/walde/issues/1242)) ([aa22b59](https://github.com/accelerates-it/walde/commit/aa22b59fc27eecf3642073cd77ba2fbb5d98e699))
* **hub:** manage site custom domains from the Home stage cards ([#1239](https://github.com/accelerates-it/walde/issues/1239)) ([#1241](https://github.com/accelerates-it/walde/issues/1241)) ([6ee8b8e](https://github.com/accelerates-it/walde/commit/6ee8b8e298f167150cc4b2806e718923fd00dacd))
* **hub:** restructure the custom format editor into an expandable field table ([#1115](https://github.com/accelerates-it/walde/issues/1115)) ([0d5c37e](https://github.com/accelerates-it/walde/commit/0d5c37ef629d18e58d09b9c37796bb43035cc324))
* **metering:** the metering system — contract, ingest pipeline, EM tooling, agent emission, meter lake, and cost estimates (specs 01–05) ([#1153](https://github.com/accelerates-it/walde/issues/1153)) ([40d8f17](https://github.com/accelerates-it/walde/commit/40d8f174d76a0d48dc238b62df6e2b863be69f10))
* **sdk:** the usage subject — admin.usage().summary() and .breakdown() over the two tenant usage reads (plan-included-usage spec 06) ([051ce9f](https://github.com/accelerates-it/walde/commit/051ce9f96fe471b430b4d28147d937753c52a7cb))
* **shares:** the shareable links — share operations, public resolution, and the share view (spec issues/2026-10-24-shareable-links) ([#1417](https://github.com/accelerates-it/walde/issues/1417)) ([884961b](https://github.com/accelerates-it/walde/commit/884961b80014666aabfe03e96169a50f7cfb7529))
* stream native model thinking end to end ([#1348](https://github.com/accelerates-it/walde/issues/1348)) ([#1351](https://github.com/accelerates-it/walde/issues/1351)) ([81ec08d](https://github.com/accelerates-it/walde/commit/81ec08d1b8f63f4337c79534e820cc5d5e6eeb0c))
* the em-hub Operate shell, the global users listing, and the shared table/pill primitives ([#1392](https://github.com/accelerates-it/walde/issues/1392)) ([afb1535](https://github.com/accelerates-it/walde/commit/afb1535a824419f1bcd7ec8b36572d2cf72374a6))


### Bug Fixes

* **api,sdk:** the content manifest stays on the v1 stamp every deployed SDK accepts — format and references ride on it as additive attributes, and a reprovision re-stamps a 2026-12-01 manifest ([#1625](https://github.com/accelerates-it/walde/issues/1625)) ([b50404c](https://github.com/accelerates-it/walde/commit/b50404c255c8f38d73fd7aaed086a47a2d1be8fa))
* **content:** the listing hides soft-deleted posts, so a deleted key publishes a new post ([#1603](https://github.com/accelerates-it/walde/issues/1603)) ([71cbf07](https://github.com/accelerates-it/walde/commit/71cbf07c02e4deef76d9ebe9aa121083b25edb9a))
* estimate/Chief-of-Staff/shareable-links rollout findings (beta chat 0cd78524 investigation) ([#1423](https://github.com/accelerates-it/walde/issues/1423)) ([77d61c7](https://github.com/accelerates-it/walde/commit/77d61c7e07e4385643a817e8a64f0195984acc76))
* **sdk:** mock the notification relay under walde dev — no-argument MakeWaldeCloud() no longer 500s locally ([#1276](https://github.com/accelerates-it/walde/issues/1276)) ([264b0fc](https://github.com/accelerates-it/walde/commit/264b0fc672b6e1ff50fbf6f2aff03f2aad797984))
* **sdk:** send Content-Length on the presigned brief-asset PUT (beta 2026-10-08) ([#1346](https://github.com/accelerates-it/walde/issues/1346)) ([4d817d7](https://github.com/accelerates-it/walde/commit/4d817d7d24fcae251c8d5ba678d223cd5d5b2965))

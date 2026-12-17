![Talos Foundry](gallery/cover.png)

Choose a production target in **Arknights: Endfield** and follow the chain from raw materials to a working factory layout. Check machine counts, power and floor space before you build.

![Production plan for an SC Valley Battery](gallery/planner-1.png)

| Generated layout and routes | Crop yields and harvest plan |
|:---|:---|
| ![Generated layout and routes](gallery/planner-3.png) | ![Crop yields and harvest plan](gallery/planner-2.png) |

| Crafting requirements | Facility database |
|:---|:---|
| ![Crafting requirements](gallery/planner-4.png) | ![Facility database](gallery/planner-5.png) |

Try **Production Planner → Create layout** to place facilities and route connections. Open the build sheet to take the plan into the game. The planner works offline. Community blueprint lookups use the network.

### Run locally

With Node.js and npm installed, run `npm ci` and `npm run dev`. Use `npm test` to check the planning engine. For the Windows app, install Rust (MSVC), Visual Studio C++ Build Tools and WebView2, then run `npm run desktop`.

This planner edition excludes the separate mod launcher. Game data comes from a [version 1.7 snapshot](https://github.com/rmxlinux/EndfieldData/tree/3ac2c39c0b9ceafd6d8d656b34b0ba62b988195b/TableCfg). Unofficial fan project. Game art and names belong to their respective owners.

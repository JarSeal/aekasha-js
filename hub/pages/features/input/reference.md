## Key APIs

- [`createActionMap`](api:createActionMap), [`getActionMap`](api:getActionMap) and
  [`getActionMaps`](api:getActionMaps); [`ActionMap`](api:ActionMap) and
  [`ActionState`](api:ActionState).
- [`setActionContextEnabled`](api:setActionContextEnabled) and
  [`isActionContextEnabled`](api:isActionContextEnabled).
- [`recordActions`](api:recordActions) and [`playActionRecording`](api:playActionRecording).
- [`getConnectedGamepads`](api:getConnectedGamepads),
  [`onGamepadConnected`](api:onGamepadConnected) and
  [`onGamepadDisconnected`](api:onGamepadDisconnected).
- [`getLastInputDevice`](api:getLastInputDevice),
  [`onLastInputDeviceChange`](api:onLastInputDeviceChange) and
  [`getGamepadFamily`](api:getGamepadFamily) ([`LastInputDevice`](api:LastInputDevice),
  [`GamepadFamily`](api:GamepadFamily)).
- [`createKeyBinding`](api:createKeyBinding), [`createMouseBinding`](api:createMouseBinding) and
  [`createTouchBinding`](api:createTouchBinding); [`KeyBinding`](api:KeyBinding),
  [`MouseBinding`](api:MouseBinding), [`TouchBinding`](api:TouchBinding) and
  [`KeyChord`](api:KeyChord).
- [`getKeyChordLabel`](api:getKeyChordLabel) and
  [`GAMEPAD_BUTTON_NAMES`](api:GAMEPAD_BUTTON_NAMES), for a rebinding screen.
- Groups: [`InputGroupDef`](api:InputGroupDef), with [`ActionMapOpts`](api:ActionMapOpts)'
  `groups`, [`ActionDef`](api:ActionDef)'s `groupId` and [`BindingMeta`](api:BindingMeta)'s
  `group`.
- Fullscreen: [`isFullscreenAvailable`](api:isFullscreenAvailable),
  [`isFullscreen`](api:isFullscreen), [`setFullscreenAsync`](api:setFullscreenAsync),
  [`toggleFullscreenAsync`](api:toggleFullscreenAsync) and
  [`onFullscreenChange`](api:onFullscreenChange).
- The browser's shortcuts: [`DefaultBrowserBehaviorConfig`](api:DefaultBrowserBehaviorConfig)
  (`AppConfig.defaultBrowserBehavior`), [`resolveBrowserBehavior`](api:resolveBrowserBehavior),
  and the catalogue: [`BROWSER_BEHAVIORS`](api:BROWSER_BEHAVIORS),
  [`getBrowserBehaviorChords`](api:getBrowserBehaviorChords),
  [`getBrowserBehaviorBlockable`](api:getBrowserBehaviorBlockable),
  [`isBrowserBehaviorOnPlatform`](api:isBrowserBehaviorOnPlatform) and
  [`isMetaModPlatform`](api:isMetaModPlatform).

## Read more

- [Characters](hub:features/characters): the player brains read action maps.
- [Physics](hub:features/physics#stepping): the fixed steps the actions are sampled for.
- [UI kit](hub:features/ui-kit/overlays#dialogs): a pause menu that switches the contexts.
- [Game UI](hub:features/ui-kit/game): the prompts that follow the device, a controls page that
  rebinds a map, and menus a gamepad moves through.
- [Embedding](hub:examples/embed#the-options): the mount's input scope, which decides where the
  engine listens and what it prevents.
- The API reference: [`input/`](hub:documentation/aekasha/input) of `aekasha`.

::: claude-md
:::

# PF2e Automated Action Tracker

A built in tracker for counting the number of actions taken by each combatant.  Useful for new players and GMs alike - never wonder again how many actions
a combatant has left, or if a particular combatant has used their reaction.  This module is designed to handle all of that for you - so you can focus on
the fun parts of combat - **destroying your enemies!**

### Features
* **Automatic Pip Tracking**: Injects action pips directly into the Combat Tracker for real-time tracking.
* **Chronological Action History Log**:
    * **Tracker & PF2e HUD Scroll Button:** Low-profile scroll icon on every combatant and subordinate row in both the core Combat Tracker and PF2e Token HUD.
    * **Viewport-Aware Hover Tooltip:** Hover to inspect a compact chronological timeline of the current turn's actions, nested complex activity steps, and reaction turn/round context without covering the `Reactions:` row.
    * **Live Action History Window:** Click to open a dark-themed, live-updating window displaying combined PF2e action glyphs, `Quickened`/`Overspent` badges, reaction turn context, left-click chat card focusing, and per-entry Undo (including free actions and top-level minion actions).
    * **Unified Turn Audit & Filter Tabs:** When subordinates are active in the tracker, switch between **Combined** (interleaved chronological timeline with portrait/name badges), **[Master]**, and individual **[Subordinate]** tabs.
* **Movement Intelligence**: Detects all move actions. It even calculates cost adjustments for Difficult Terrain and Greater Difficult Terrain using V12 Regions.
* **PF2e Rule Integration:**
    * **Dynamic Action Economy:** The action slot engine dynamically calculates capacity in real-time, safely managing complex condition overlaps (e.g., *Quickened* + *Slowed* + *Stunned*).
    * **Mid-Turn Condition Dynamics:** Applies or removes action constraints instantly when conditions like *Stunned* are added or removed mid-turn, instantly updating available reactions.
    * **Feat Integration:** Automatically supports extra action and reaction slots from feats like *Combat Reflexes*, *Divine Reflexes*, *Esoteric Reflexes*, *Tactical Reflexes*, and *Reaction-Time*.
    * **Slowed/Stunned**: Automatically drains actions at turn start and decrements the Stunned condition per RAW.
* **Multiple Attack Penalty (MAP) Tracking**: Tracks your current Multiple Attack Penalty (standard or agile) and displays it directly in the tracker interface.
* **PF2E Token HUD Integration**: Seamlessly integrates with the Token HUD so you can view action pips directly on your selected tokens, keeping your eyes on the battlefield.
* **Summons, Companions, Familiars, Eidolons & Mounts**:
    * **Summoned Minions** (*PF2e Summons Assistant*): Indented beneath their summoner; automatically gain 2 actions when summoned and when Sustained.
    * **Animal Companions** (*PF2e Companion Compendia*): Ownership-matched and indented beneath their owner; supports **Mature+** 1 free *Stride or Strike* action and RAW Command lockout.
    * **Familiars** (core PF2e): Indented beneath their master; supports **Independent** (1 unrestricted free action if not Commanded, with RAW Command lockout).
    * **Eidolons** (*PF2e Companion Compendia*): Shares the Summoner's 3+1 action pool, 1-reaction pool, MAP, and **Act Together** sequences.
    * **Mounts** (*Rideable*): Indented beneath their rider with a Mounted badge; shares Multiple Attack Penalty (MAP) with the rider, automatically logs **Mount**/**Dismount** (1 action), suppresses duplicate movement charges on the rider, preserves Mature companion rules, and nests **Cavalier's Charge** mount Strides under the rider's activity.
    * **Token HUD Combat Exclusion & Turn Skipping**: Toggle individual companion/minion tokens out of or back into the current combat from the Token HUD, and automatically skip hidden subordinate combatants in the turn order.
* **Complex Action Handling**: Support for complex activities with subordinate actions.
    * **Subordinate Actions:** Handles logic for things like Doctor's Visitation, tracking the Stride followed by your choice of healing skill (with varied cost), as well as cross-actor activities like **Act Together** and **Cavalier's Charge**.
    * **Interrupted Movement:** Supports advanced feats like Dual-Weapon Blitz. You can pause your Stride, resolve Strikes, and resume moving; the module tracks your total coordinate history against the system ruler to ensure you stay within your movement budget.
    * **Graceful Degradation:** If an activity is "broken" (e.g., moving too far during a complex action), the tracker automatically converts the movement to a standard action and notifies the user and GM via whisper (if set to receive these types of whispers).
    * **Predictive & Nested Hover:** Hover over complex action pips to see what step is expected next and view nested child actions.
    * **Homebrew & Custom Activities:** Add or override complex activities via the GM JSON configuration dialog, public module API/hook, or item-level flags (`extraReactions`, `quickenedSlugs`). See [HOMEBREW.md](HOMEBREW.md) for schemas and examples.
* **Smart Detection**: Distinguishes between a player simply linking a spell or item in chat versus actually clicking Cast/Use.
* **Undo & Reroll Protection**: Automatically refunds actions if a chat message is deleted or a movement is undone (Ctrl+Z). Corrects the log when system rerolls are used.
* **Enhanced Undo:** When an action is removed or undone in the tracker, it attempts to roll back changes made:
    * **Damage Reversion:** Heals target tokens and restores shield HP from applied damage.
    * **Resource Refunds:** Restores spent Spell Slots and Focus Points to the caster.
    * **Item Restoration:** Re-inflates consumable item quantities (scrolls, potions) and usage frequencies.
    * **Effect Deletion:** Automatically deletes active effects or conditions created automatically by the action (if any).
    * **Hero Point Refund:** Automatically re-credits hero points spent during rerolls.
    * **Sustain Queue:** Removes any pending sustain notifications for the action.
* **Sustain Tools**: Sends reminders with clickable buttons to Sustain a spell (logging an action) or let it lapse (with partial cleanup).
* **Privacy & Stealth**: Respects Secret Rolls; players will not see pips generated by rolls made hidden to the GM.

### Interactive Controls
* **Hover:** Get detailed info about exactly what each pip represents.
* **Left-Click:** Jump directly to the chat card that generated the action (works on both tracker pips and Action History window entries).
* **Right-Click:** Manually remove a pip (perfect for accidental clicks).
* **Manual Button:** A dedicated button to add actions for unique edge cases.
* **Minion/Companion Grant Button (⚡):** Manually grant or revoke 2 actions on a minion/companion row.
* **Action History Button (📜):** Hover for a chronological summary of the turn's actions; click to open the live Action History window with filter tabs and per-entry Undo.


## Installation
Requires the following modules:
* [lib-wrapper](https://foundryvtt.com/packages/libWrapper)
* [socketlib](https://foundryvtt.com/packages/socketlib)

Optional / Recommended modules for companion features:
* [PF2e Summons Assistant](https://foundryvtt.com/packages/pf2e-summons-assistant) *(required for Summoned Minion tracking)*
* [PF2e Companion Compendia](https://foundryvtt.com/packages/pf2e-animal-companions) *(required for Animal Companion & Eidolon tracking)*
* [Rideable](https://foundryvtt.com/packages/Rideable) *(required for Mount tracking)*

## Settings
* **UI Integration:**
    * **Show Core Combat Tracker UI:** Display action tracking controls directly inside the native Foundry combat tracker.
    * **Show PF2e HUD Tracker UI:** Display action tracking controls in the PF2e Token HUD tracker when that module is active.
* **Whisper Alerts:** Configure automated whispers for overspending actions/reactions, underspending (ending turns with actions left), reminders to Sustain spells (default on), breaking complex actions, and undo warnings.
* **Summons & Companions:**
    * **Track Summoned Minions (PF2e Summons Assistant):** Track summoned minions beneath their summoner.
    * **Track Animal Companions (PF2e Companion Compendia):** Track player-owned animal companions beneath their owner.
    * **Track Eidolons (PF2e Companion Compendia):** Track Summoner Eidolons in the Summoner's shared pool.
    * **Track Familiars:** Track player-owned familiars (including *Independent*) beneath their master.
    * **Track Mounts (Rideable):** Track mounted creatures beneath their rider and suppress duplicate rider movement charges.
* **Advanced Features:**
    * **Enhanced Undo:** Automatically revert system resource mutations (HP, Spell Slots, Focus Points, Consumables, and Hero Points) when an action is undone.
    * **Alert on Manual Undo Cleanup:** When Enhanced Undo is disabled, whispers a helpful checklist of resources to manually check/revert to the GM rather than deleting rolls and chat cards.
    * **Homebrew Complex Activities (GM Only):** Paste or upload a JSON array of custom `SpecialActivity` definitions to add new activities or override built-in ones. See [HOMEBREW.md](HOMEBREW.md).
    * **Debug Mode:** Verbose logging in the browser console (`F12`) for troubleshooting action detection, movement, and companion tracking.

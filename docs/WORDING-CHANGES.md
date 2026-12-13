# Wording changes

Every text change from the wording pass. The words only: no feature, entity ID, event name, environment variable or command changed. The glossary is in [WORDING.md](WORDING.md).

| Screen or file | Old | New | Why |
|---|---|---|---|
| Menu bar | ['alerts', 'Alerts'] | ['alerts', 'Notifications'] | Requested: Notifications |
| First-run setup | help="8 digits, printed in the BmhDrives log when it started (docker logs bmhdrives)" | help="8 digits, in the BmhDrives log (docker logs bmhdrives)" | Fewer words |
| Server offline | <p>Couldn’t reach the BmhDrives server. Check that it’s running, then reload.</p><button type="button" class="btn primary" onClick={() => location.reload()}>Reload</button> | <p>Can’t reach the BmhDrives server. Start it, then reload this page.</p><button type="button" class="btn primary" onClick={() => location.reload()}>Reload Page</button> | Says what to do; verb names result |
| Page not found | <span>This page doesn’t exist.</span> | <span>Check the link, or go back to your drives.</span> | Repeated the title; now says what to do |
| Notifications | <h1>Alerts</h1><p>Drive health changes, self-test results and hosts that stop reporting.</p> | <h1>Notifications</h1><p>Health changes, self-test results and hosts that stop reporting.</p> | Requested: Notifications |
| Notifications | <h2>Where Alerts Go</h2> | <h2>Channels</h2> | One name: Channel |
| Notifications | >Send alerts to your phone through Home Assistant, by email, to Discord or Telegram, or to any web address.</Empty> | >Add Channel to send notifications to Home Assistant, email, Discord, Telegram or a webhook.</Empty> | Empty screen names the one action |
| Notifications | kind{c.events.length === 1 ? '' : 's'} of alert | kind{c.events.length === 1 ? '' : 's'} of notification | Notifications |
| Notifications | <Pill>Off</Pill> : c.last_error | <Pill>Paused</Pill> : c.last_error | Matches the Send Notifications switch |
| Notifications | title="Nothing Yet">Alerts show here as they happen. | title="No Notifications Yet">Notifications appear here as they happen. | Empty screen says what appears |
| Edit channel | toast('Test message sent', 'positive') | toast('Test notification sent', 'positive') | One word per thing |
| Edit channel | `Delete “${c.name}”? Alerts stop going there.` | `Delete “${c.name}”? Notifications stop going there.` | Notifications |
| Edit channel | <Icon name="trash" size={16} />Delete</button>}       <span class="grow">{err && <span class="error-text">{err}</span>}</span>       <button class="btn" disabled={busy} onClick={() => save(true)}> | <Icon name="trash" size={16} />Delete Channel</button>}       <span class="grow">{err && <span class="error-text">{err}</span>}</span>       <button class="btn" disabled={busy} onClick={() => save(true)}> | Button names the result |
| Edit channel | help="persistent_notification shows in Home Assistant’s notifications. For your phone, use its notify action, such as notify.mobile_app_pixel_8 (Settings → Developer Tools → Actions lists them)." | help="persistent_notification shows in Home Assistant. For a phone, use its notify action, such as notify.mobile_app_pixel_8 (listed under Tools → Actions)." | Shorter; current HA menu name |
| Edit channel | BmhDrives runs outside Home Assistant, so add Home Assistant’s address and a token under Settings first. | First add Home Assistant’s address and token in Settings → Home Assistant. | Says what to do |
| Edit channel | help="Receives a POST with the alerts as JSON" | help="Receives a POST with the notifications as JSON" | Notifications |
| Edit channel | <SwitchRow title="On" desc="Turn off to pause this channel" | <SwitchRow title="Send Notifications" desc="Off pauses this channel" | Toggle ON state was unclear |
| Settings | desc="When a drive is graded Replace Soon. SMART failures, failing attributes and failed self-tests always count." | desc="Limits that make a drive Replace Soon. A failed SMART check or self-test always counts." | Fewer words |
| Settings | label="Hard Drive Too Hot" help="In °C. Most hard drives are rated to 55–60°C." | label="Hard Drive Heat Limit" help="Most hard drives are rated to 55–60°C" | Label states what the number is |
| Settings | label="SSD Too Hot" help="In °C. Most SSDs throttle at 70°C or more." | label="SSD Heat Limit" help="Most SSDs slow down above 70°C" | Plain language |
| Settings | label="SSD Worn" help="Rated life used, as the drive reports it" | label="SSD Life Used Limit" help="Share of its rated writes the SSD has used" | One term: Life Used |
| Settings | label="Old Drive" help="Powered on longer than this. 0 turns it off." | label="Age Limit" help="Power-on time. 0 turns it off" | Label states what the number is |
| Settings | help="Alert this many days before a warranty ends. 0 turns it off." | help="Notify this many days before a warranty ends. 0 turns it off" | Notifications; no period |
| Settings | desc="How often hosts read their drives. Each host can change this." | desc="Defaults for every host. Each host can override them." | Clearer scope |
| Settings | help="0 means three missed readings" | help="0 = after three missed readings" | Shorter |
| Settings | desc="The default for hosts. Better for hard drives: each wake-up is wear. A sleeping drive is skipped and read the next time it’s awake." | desc="Skips a sleeping drive and reads it when it next wakes. Saves wear." | One sentence |
| Settings | help="Listing the drives can wake some of them, so it’s done this often. Read Now always looks." | help="Listing drives can wake them. Read Now always looks." | Shorter |
| Settings | help="So a drive that’s always asleep is still checked. 0 never wakes it: it’s read only while awake." | help="So an always-asleep drive is still checked. 0 = never wake it" | Shorter |
| Settings | It’s connected already: Home Assistant finds it under <strong>Settings → Devices & Services</strong>, and Home Assistant alert channels work without setup. | Connected. Find it in Home Assistant under <strong>Settings → Devices & Services</strong>. Home Assistant channels need no setup. | Shorter; Notifications |
| Settings | desc="For Home Assistant alert channels. To show drives in Home Assistant, add the BmhDrives integration there with an API key below." | desc="Needed for Home Assistant channels. To show drives in Home Assistant, add the BmhDrives integration with an API key." | Notifications |
| Settings | desc="For the Home Assistant integration and scripts. Agents have their own keys on each host’s page." | desc="Lets the Home Assistant integration and scripts use BmhDrives. Agents use Agent Keys instead." | Separates API Key from Agent Key |
| Settings | No API keys yet. | No API keys yet. Create one to connect Home Assistant. | Empty state names the action |
| Settings | {k.scope === 'control' ? 'Read And Run Tests' : 'Read Only'} | {k.scope === 'control' ? 'View And Run Self-Tests' : 'View Only'} | “Read” clashed with drive readings |
| Settings | >Revoke Key</button> | >Revoke API Key</button> | Names the thing |
| Settings | toast('Key revoked') | toast('API key revoked') | Same word as the button |
| Create API key | >Create Key</button> | >Create API Key</button> | Same name as the dialog |
| Create API key | 'Can view everything, run and stop self-tests, and turn schedules on and off. Needed for the Home Assistant buttons and switches.' : 'Can view drives, hosts and alerts only.' | 'Views everything, runs and stops self-tests, turns schedules on and off. Needed for Home Assistant buttons and switches.' : 'Views drives, hosts and notifications only.' | Shorter; Notifications |
| Create API key | [{ value: 'control', label: 'Read And Run Tests' }, { value: 'read', label: 'Read Only' }] | [{ value: 'control', label: 'View And Run Self-Tests' }, { value: 'read', label: 'View Only' }] | Same as the table |
| Schedules | { hdd: 'all HDDs', ssd: 'all SSDs', nvme: 'all NVMe' } | { hdd: 'all hard drives', ssd: 'all SSDs', nvme: 'all NVMe drives' } | Same drive-type names everywhere |
| Schedules | <p>Regular self-tests catch failing drives early. Each schedule is also a switch in Home Assistant.</p> | <p>Regular self-tests catch failing drives early. Each schedule is also a Home Assistant switch.</p> | Shorter |
| Schedules | title="No Schedules" | title="No Schedules Yet" | Consistent empty titles |
| Schedules | Add The Usual Two</button> | Add Recommended Schedules</button> | Names the result |
| Schedules | A short test every week and a long test every month suits most drives. | A weekly short self-test and a monthly long self-test suit most drives. | One term: Self-Test |
| Schedules | name: 'Weekly Short Test' | name: 'Weekly Short Self-Test' | Self-Test |
| Schedules | name: 'Monthly Long Test' | name: 'Monthly Long Self-Test' | Self-Test |
| Schedules | toast('Added a weekly short test and a monthly long test', 'positive') | toast('Recommended schedules added', 'positive') | Same words as the button |
| Edit schedule | `Delete “${s.name}”? Tests it already started keep running.` | `Delete “${s.name}”? Self-tests it already started keep running.` | Self-Test |
| Edit schedule | <Icon name="trash" size={16} />Delete</button>} | <Icon name="trash" size={16} />Delete Schedule</button>} | Button names the result |
| Edit schedule | placeholder={`${f.kind === 'long' ? 'Long' : 'Short'} test, ${f.frequency}`} | placeholder={`${f.kind === 'long' ? 'Long' : 'Short'} self-test, ${f.frequency}`} | Self-Test |
| Edit schedule | <span class="label">Test</span><Seg value={f.kind} onChange={set('kind')} label="Test" options={[{ value: 'short', label: 'Short (about 2 min)' }, { value: 'long', label: 'Long (hours)' }]} /> | <span class="label">Self-Test</span><Seg value={f.kind} onChange={set('kind')} label="Self-Test" options={[{ value: 'short', label: 'Short (about 2 minutes)' }, { value: 'long', label: 'Long (several hours)' }]} /> | Units spelled out |
| Edit schedule | A long test reads the whole drive for hours. Once a month is plenty; more often adds wear and heat for little gain. | A long self-test reads the whole drive for hours. Monthly is enough; more often adds wear and heat. | Shorter |
| Edit schedule | { value: 'first', label: 'First weekday of the month' }, { value: 'date', label: 'A date' } | { value: 'first', label: 'First chosen weekday' }, { value: 'date', label: 'A date' } | “First weekday” read as Monday |
| Edit schedule | <strong>Hosts And Kinds</strong> | <strong>Hosts And Drive Types</strong> | Clearer |
| Edit schedule | />Everything on {h.name}</label> | />All drives on {h.name}</label> | Clearer |
| Edit schedule | <strong>Single Drives</strong> | <strong>Individual Drives</strong> | Clearer |
| Users | viewer: 'Can see every drive, host, test and alert', | viewer: 'Views drives, hosts, self-tests and notifications', | One short line per role |
| Users | operator: 'Can also run self-tests, edit drive details and warranty, and manage schedules', | operator: 'Viewer, plus runs self-tests, edits drive details and edits schedules', | No vague “manage” |
| Users | admin: 'Full access, including hosts, alerts, settings and users', | admin: 'Operator, plus hosts, agents, notifications, settings and users', | Says exactly what is added |
| Edit user | <Field label="Work Email (Optional)" class="full"> | <Field label="Email (Optional)" class="full"> | Shorter |
| Edit user | <Icon name="trash" size={16} />Delete</button>} | <Icon name="trash" size={16} />Delete User</button>} | Button names the result |
| Edit user | <SwitchRow title="Disabled" desc="This user can’t sign in" | <SwitchRow title="Block Sign-In" desc="On: this user can’t sign in" | ON state was a double negative |
| Account | <Field label="Work Email (Optional)"> | <Field label="Email (Optional)"> | Same label as Users |
| Dashboard | <th class="right">Temp</th><th class="right">Powered On</th> | <th class="right">Temperature</th><th class="right">Power-On Time</th> | No abbreviation; one term |
| Dashboard | <span class="faint">Not supported</span> | <span class="faint">No self-tests</span> | Said what was unsupported |
| Dashboard | toast('Asked every host for fresh readings', 'positive') | toast('Reading all hosts now', 'positive') | Matches Read All Now |
| Dashboard | 'This server hasn’t found any drives yet. Add an agent on each machine with drives (one command to copy and paste), or give this server access to its drives.' | 'No drives yet. Add Agent to connect your first host, or give this server access to its own drives.' | Host, not machine; one action |
| Dashboard | <h2>Recent Alerts</h2> | <h2>Recent Notifications</h2> | Notifications |
| Drive | ['alerts', 'Alerts'] | ['alerts', 'Notifications'] | Notifications |
| Drive | 'This drive is Unhealthy. A long test reads every part of it for hours, which can push a failing drive further. Back up its data first. Start the long test anyway?' | 'This drive is Unhealthy. A long self-test reads all of it for hours and can push a failing drive further. Back up its data first. Start the long self-test anyway?' | Self-Test |
| Drive | 'Stop the self-test on this drive? It doesn’t harm the drive; the test just won’t give a result.' | 'Stop the self-test? It doesn’t harm the drive, but the self-test gives no result.' | Shorter |
| Drive | toast('Stopping the self-test') | toast('Self-test stopping') | Same word as Stop Self-Test |
| Drive | toast('Reading the drive again') | toast('Reading the drive now') | Matches Read Now |
| Drive | <Icon name="play" size={16} />Short Test</button> | <Icon name="play" size={16} />Run Short Self-Test</button> | Verb first; one term |
| Drive | <Icon name="play" size={16} />Long Test</button> | <Icon name="play" size={16} />Run Long Self-Test</button> | Verb first; one term |
| Drive | ['Powered On', d.power_on_hours == null | ['Power-On Time', d.power_on_hours == null | One term |
| Drive | life != null && ['Life Left', `${fmt(life)}%`, `${fmt(m.wear_pct)}% of rated writes used`], | life != null && ['Life Used', `${fmt(m.wear_pct)}%`, 'Share of its rated writes used'], | One term: Life Used (same as Home Assistant) |
| Drive | 'Reserve the SSD uses to replace worn cells, not free space' | 'Reserve for worn cells, not free space' | Shorter |
| Drive | ['SMART Self-Check', | ['SMART Health Check', | “Self-check” was confused with Self-Test |
| Drive | This drive wasn’t in {host?.name \|\| 'its host'}’s last report. It may have been removed, failed or renamed. Last seen {ago(d.last_seen)}. | Missing from {host?.name \|\| 'its host'}’s last report: removed, failed or renamed. Last seen {ago(d.last_seen)}. | Shorter |
| Drive | The drive was asleep at the last reading, so it was left alone. These are its readings from {ago(d.last_seen)}. | Asleep at the last reading, so left alone. Readings shown are from {ago(d.last_seen)}. | Shorter |
| Drive | The last reading failed: {d.error} | Last reading failed: {d.error} | Shorter |
| Drive | 'Why it’s Unhealthy' : d.grade === 'replace_soon' ? 'Why it should be replaced soon' : 'Worth knowing' | 'Why It’s Unhealthy' : d.grade === 'replace_soon' ? 'Why It’s Replace Soon' : 'Worth Knowing' | Title Case; grade name exact |
| Drive | Nothing wrong found. {d.grade_since | No problems found. {d.grade_since | Plainer |
| Drive | toast(a.ignored ? 'Counting it again' : 'Ignored on this drive') | toast(a.ignored ? 'Attribute counted again' : 'Attribute ignored on this drive') | Same words as the buttons |
| Self-Tests tab | <p>A short test takes about 2 minutes; a long test reads the whole surface and can take hours. The drive keeps working meanwhile.</p> | <p>Short: about 2 minutes. Long: reads the whole drive, several hours. The drive stays usable.</p> | Shorter |
| Self-Tests tab | Run a short test to check the drive quickly. | Run Short Self-Test to check the drive in about 2 minutes. | Names the button |
| Self-Tests tab | <th>Test</th><th>Result</th><th>When</th><th class="right hide-sm">At Hour</th> | <th>Self-Test</th><th>Result</th><th>When</th><th class="right hide-sm">Drive Age (Hours)</th> | “At Hour” was unclear |
| Self-Tests tab | manual: 'Started here' | manual: 'Started in BmhDrives' | Clearer |
| Details tab | {d.archived ? 'Restore' : 'Archive'}</button> | {d.archived ? 'Restore Drive' : 'Archive Drive'}</button> | Button names the result |
| Notifications tab | title="No Alerts">Nothing has happened to this drive yet. | title="No Notifications Yet">Notifications about this drive appear here. | Empty screen says what appears |
| Hosts | >Problem< | >Read Error< | “Problem” said nothing |
| Hosts | <p>This server reads its own drives. Other machines run the BmhDrives agent and report here.</p> | <p>This server reads its own drives. Other hosts report through the agent.</p> | Host, not machine |
| Hosts | title="No Hosts" | title="No Hosts Yet" | Consistent |
| Hosts | >Add an agent to start.< | >Add Agent to connect your first host.< | Names the action |
| Host | toast('Asked for fresh readings' | toast('Reading this host now' | Matches Read Now |
| Host | 'Make a new agent key? The current key stops working at once; update the agent with the new one.' | 'Replace the Agent Key? The current one stops working at once. Reinstall the agent with the new key.' | Same words as the button |
| Host | This can’t be undone. Remove the agent from the machine too. | This can’t be undone. Remove the agent from the host too. | Host, not machine |
| Host | Copy the new key now. It’s shown only once. | Copy the new Agent Key now. It’s shown only once. | Names the secret |
| Host | New Agent Key</button> | Replace Agent Key</button> | Verb first |
| Host settings | desc="Better for hard drives: each wake-up is wear. A sleeping drive is skipped and read the next time it’s awake." | desc="Skips a sleeping drive and reads it when it next wakes. Saves wear." | Same as Settings |
| Add Agent | >On the machine, as root, paste:< | >On the host, as root, paste:< | Host, not machine |
| Add Agent | >On the machine with the drives, paste:< | >On the host, paste:< | Host, not machine |
| Agents | >Install the agent on a machine with drives, and it shows up here.< | >Add Agent to connect your first host.< | Names the action |
| Add Agent | 'Make a new setup token? Commands with the old one stop working. Machines already set up keep working.' | 'Replace the Enrollment Token? Commands with the old one stop working. Hosts already added keep working.' | Enrollment Token ≠ Setup Code |
| Add Agent | toast('New setup token made' | toast('Enrollment Token replaced' | Same words as the button |
| Add Agent | >Adding agents with the setup token is turned off. < | >The Enrollment Token is off, so new agents can’t join. < | Says the effect |
| Add Agent | >Copy one line, paste it on the machine with the drives, and it shows up here with all its drives.< | >Run one command on the host. It appears here with its drives.< | Shorter |
| Add Agent | >What does the machine run?< | >What does the host run?< | Host, not machine |
| Add Agent | >Copy and paste this on the machine< | >Run this on the host< | Host, not machine |
| Add Agent | help="How the machine reaches this server: the address you open BmhDrives at from another device. Use the IP address if names don’t work on your network." | help="The address the host uses to reach BmhDrives. Use the IP address if names don’t resolve." | Shorter |
| Add Agent | >Remove the agent from a machine< | >Remove an agent< | Host, not machine |
| Add Agent | title="Setup Token" desc="The commands above contain it. Anyone with it can add machines to BmhDrives, so treat it like a password." | title="Enrollment Token" desc="Lets a new host join. It’s in the commands above; keep it secret." | Distinct from Setup Code |
| Add Agent | >New Token< | >Replace Enrollment Token< | Verb first; names the secret |
| Add Agent | >After setting up your machines, you can make a new token or turn it off: machines already set up keep working with their own keys.< | >Hosts already added keep working with their own Agent Keys if you replace or turn off this token.< | Shorter |
| Edit bays | <Field label="Machine"> | <Field label="Model"> | Host, not machine |
| Edit bays | help="NVMe drives inside the machine" | help="NVMe drives inside the host" | Host, not machine |
| Edit bays | Draw this machine’s bays | Draw this host’s bays | Host, not machine |
| Bay legend | ['unhealthy', 'Unhealthy or missing'], ['testing', 'Self-test running'], ['vacant', 'Empty'] | ['unhealthy', 'Unhealthy Or Missing'], ['testing', 'Self-Test Running'], ['vacant', 'Empty Bay'] | Title Case; see decision 2 |
| Notification: new host | message: 'Set up with the BmhDrives agent command.' | message: 'Added with the Enrollment Token.' | Names the secret |
| Notification: grade | message: r.reasons.filter((x) => x.level !== 'healthy').map((x) => x.text).join('\n') \|\| 'No problems found.', | message: [r.reasons.filter((x) => x.level !== 'healthy').map((x) => x.text).join('; ') \|\| 'No problems found.', worse ? NEXT_STEP[r.grade] : ''].filter(Boolean).join('\n'), | Line 1 what happened, line 2 what to do |
| Notification: missing | message: 'It wasn’t in the last report. It may have been removed, failed or renamed.' }); | message: 'Not in the last report: removed, failed or renamed.\nCheck the drive and its cable.' }); | What happened, then what to do |
| Notification: self-test failed | message: `${done?.text \|\| ''}${done?.lba != null ? ` First error at LBA ${done.lba}.` : ''}`.trim() }); | message: [`${done?.text \|\| ''}${done?.lba != null ? ` First error at LBA ${done.lba}.` : ''}`.trim(), NEXT_STEP.unhealthy].filter(Boolean).join('\n') }); | Adds what to do |
| Notification: self-test stopped | title: `${label} on ${driveName(d)} (${host.name}) was stopped`, message: done?.text \|\| '' }); | title: `${label} stopped on ${driveName(d)} (${host.name})`, message: [done?.text, 'Run it again when the drive is idle.'].filter(Boolean).join('\n') }); | Adds what to do |
| Notification: warranty | message: `The warranty ends on ${end}.${d.serial ? ` Serial ${d.serial}.` : ''}${d.seller ? ` Bought from ${d.seller}.` : ''}` }); | message: `Ends on ${end}.${d.serial ? ` Serial ${d.serial}.` : ''}${d.seller ? ` Bought from ${d.seller}.` : ''}\nFile any claim before then.` }); | Adds what to do |
| Notification: self-test not started | title: `Couldn’t start a self-test on ${driveName(d)} (${host.name})`, message: String(message \|\| '') }); | title: `Self-test didn’t start on ${driveName(d)} (${host.name})`, message: [String(message \|\| ''), 'Check that the host is reporting, then try again.'].filter(Boolean).join('\n') }); | Adds what to do |
| Notification: agent update | title: ok ? `Agent on ${host.name}: ${message}` : `Updating the agent on ${host.name} failed`, message: ok ? '' : String(message \|\| '') }); | title: ok ? `Agent on ${host.name}: ${message}` : `Agent update failed on ${host.name}`, message: ok ? '' : [String(message \|\| ''), 'Reinstall it with the command on Agents → Add Agent.'].filter(Boolean).join('\n') }); | Adds what to do |
| Notification: host offline | message: `Nothing heard since ${new Date(h.last_seen).toLocaleString()}. Check that the machine and its BmhDrives agent are running.` }); | message: `No report since ${new Date(h.last_seen).toLocaleString()}.\nCheck that the host and its agent are running.` }); | Host, not machine; two lines |
| Drive reasons | flag('unhealthy', 'The drive reports its own SMART health check as failed.'); | flag('unhealthy', 'SMART health check failed'); | Phrase, not sentence |
| Drive reasons | 'below the maker’s failure threshold now.' | 'below the maker’s failure limit' | Phrase; plainer |
| Drive reasons | 'went below the maker’s failure threshold in the past.' | 'was below the maker’s failure limit before' | Phrase; plainer |
| Drive reasons | `${raw - before} new cable errors in the last 30 days. Check or replace the SATA cable.` | `${raw - before} new cable errors in 30 days (check the SATA cable)` | Phrase |
| Drive reasons | `${raw - before} more reallocated sectors in the last 30 days (${raw} in all).` | `${raw - before} more replaced sectors in 30 days (${raw} total)` | Plain words for reallocated |
| Drive reasons | `${raw} reported (should be 0).` | `${raw} (should be 0)` | Phrase |
| Drive reasons | set('fail', 'unhealthy', `${fmtRate(rate)} of drives at this value fail within a year.`); | set('fail', 'unhealthy', `${fmtRate(rate)} of drives at this value fail within a year`); | No period |
| Drive reasons | set('warn', 'replace_soon', `${fmtRate(rate)} of drives at this value fail within a year.`); | set('warn', 'replace_soon', `${fmtRate(rate)} of drives at this value fail within a year`); | No period |
| Drive reasons | `${v} data integrity errors.` | `${v} data integrity errors` | No period |
| Drive reasons | `spare space ${v}% is below the maker’s limit of ${th}%.` | `spare space ${v}% (limit ${th}%)` | Phrase |
| Drive reasons | `spare space down to ${v}% (limit ${th}%).` | `spare space down to ${v}% (limit ${th}%)` | No period |
| Drive reasons | row.reason = `${v} (limit ${limits[key]}).`; | row.reason = `${v} (limit ${limits[key]})`; | No period |
| Drive reasons | `${v - baseline[key]} new defects in the last 30 days.` | `${v - baseline[key]} new defects in 30 days` | Phrase |
| Drive reasons | flag('unhealthy', `${metrics.wear_pct}% of rated life used.`); | flag('unhealthy', `Life Used: ${metrics.wear_pct}%`); | One term: Life Used |
| Drive reasons | flag('replace_soon', `${metrics.wear_pct}% of rated life used.`); | flag('replace_soon', `Life Used: ${metrics.wear_pct}% (limit ${R.nvmeWearPct}%)`); | One term; shows the limit |
| Drive reasons | self-test failed${lastDone.text ? ` (${lastDone.text.replace(/\.$/, '')})` : ''}.`); | self-test failed${lastDone.text ? ` (${lastDone.text.replace(/\.$/, '')})` : ''}`); | No period |
| Drive reasons | `Running hot: ${metrics.temp}°C (limit ${limit}°C). Improve cooling.` | `Too hot: ${metrics.temp}°C (limit ${limit}°C)` | Phrase |
| Drive reasons | `Powered on for over ${R.maxAgeYears} years (${Math.floor(metrics.power_on_hours / 8766)} years).` | `Older than ${R.maxAgeYears} years (${Math.floor(metrics.power_on_hours / 8766)} years powered on)` | Phrase |
| Drive reasons | text: 'This drive doesn’t support SMART, so its health can’t be read.' | text: 'No SMART support, so health can’t be read' | Phrase |
| Drive reasons | return `critical warning (${bits.join(', ') \|\| `code ${v}`}).`; | return `critical warning (${bits.join(', ') \|\| `code ${v}`})`; | No period |
| HA setup | "description": "Enter BmhDrives' address and an API key. Create the key in BmhDrives under Settings → API Keys, with Read And Run Tests access." | "description": "Enter the BmhDrives address and an API key. Create the key in BmhDrives under Settings → API Keys, with View And Run Self-Tests access." | Same access name as the web app |
| HA reauth | "description": "BmhDrives refused the API key. Create a new one in BmhDrives under Settings → API Keys, with Read And Run Tests access." | "description": "BmhDrives refused the API key. Create a new one in BmhDrives under Settings → API Keys, with View And Run Self-Tests access." | Same access name |
| HA setup | "cannot_connect": "Couldn't reach BmhDrives at this address." | "cannot_connect": "Can't reach BmhDrives at this address. Check the address and that BmhDrives is running." | Says what to do |
| HA setup | "invalid_auth": "BmhDrives refused this API key." | "invalid_auth": "BmhDrives refused this API key. Create a new one under Settings → API Keys." | Says what to do |
| HA entities | "power_on": { "name": "Powered on" } | "power_on": { "name": "Power-on time" } | One term; unit is hours |
| HA entities | "host_drives": { "name": "Drives" } | "host_drives": { "name": "Drives on host" } | Distinct from Total drives |
| HA entities | "drives_total": { "name": "Drives" } | "drives_total": { "name": "Total drives" } | Distinct from Drives needing attention |
| HA entities | "problem": { "name": "Problem" } | "problem": { "name": "Needs attention" } | On = Replace Soon, Unhealthy or Missing |
| HA entities | "reporting": { "name": "Reporting" } | "reporting": { "name": "Agent connection" } | Shows Connected / Disconnected |

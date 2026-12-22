# .NET Lego BLE implementation for nanoFramework

This project provides a .NET and .NET nanoFramework implementation of the LEGO® Bluetooth Low Energy (BLE) protocol. It aims to facilitate communication between LEGO devices and host systems by implementing the public [LEGO BLE protocol](https://lego.github.io/lego-ble-wireless-protocol-docs/index.html). The repository includes [documentation](./Docs/README.md), [protocol details](./Docs/protocol-details.md), examples, and additional elements that are not covered in the official LEGO documentation. It is based on the work from the [sharpbrick project](https://github.com/sharpbrick/docs/tree/master) and focuses on being able to create a custom device rather than being a host. Being a host is also technically possible as all the protocol is implemented.

## Disclaimer

LEGO® is a trademark of the LEGO Group of companies which does not sponsor, authorize or endorse this project. This repository is an implementation of a [public protocol](https://lego.github.io/lego-ble-wireless-protocol-docs/index.html) and is not affiliated with the LEGO Group.

## Hardware requirement

To implement the LEGO® Bluetooth Low Energy (BLE) protocol, a device with sufficient memory is required due to the memory limitations associated with Bluetooth communication. A simple ESP32 WROOM module does not provide enough memory to handle the BLE protocol effectively. Therefore, it is recommended to use a device like the ESP32-S3, which offers more memory and better performance for such tasks.

Any ESP32 module with PSRAM and nanoFramework support will work for this project. The additional PSRAM provides the necessary memory to manage the Bluetooth stack and the associated data processing. It is crucial to ensure that the chosen ESP32 module is [compatible with nanoFramework](https://github.com/nanoframework/nf-interpreter) to leverage its capabilities for this implementation.

Additionally, the specific firmware with Bluetooth support needs to be flashed onto the ESP32 module. This firmware enables the Bluetooth functionality required for communication between LEGO devices and the host system. Detailed instructions for flashing the firmware and setting up the development environment can be found in the documentation provided in this repository.

## Project structure

The solution is organized as follows:

| Project | Description |
|---|---|
| **LegoBluetoothCommon** | Shared project containing all protocol messages, enums, device classes, and hub implementations. Referenced by both nanoFramework and .NET projects. |
| **LegoBluetooth** | nanoFramework library providing the `BluetoothNano` BLE implementation. |
| **LegoBluetoothDotnet** | .NET Standard 2.0 protocol library, packaged as `LegoBluetooth.Common`. |
| **LegoDevice** | nanoFramework application that runs the hub emulator on an ESP32. |
| **DumpPayloads** | nanoFramework utility to scan and dump raw BLE payloads from real LEGO hubs. |
| **Remote** | ESP32 nanoFramework BLE central with a browser-based LEGO hub remote. |
| **DotnetLegoBluetoothTest** | .NET 8.0 unit tests (143 tests) covering all message types. |
| **NanoLegoBluetoothTests** | nanoFramework unit test project (runs on device or emulator). |
| **CommonLegoBluetoothTest** | Shared test project referenced by both test projects above. |
| **DecoderHelper** | .NET console application for decoding captured BLE communication logs. |

## Supported hub types

The following LEGO hub types can be emulated:

| Hub | Class | BLE Name | Description |
|---|---|---|---|
| Move Hub (88006) | `MoveHub` | "Move Hub" | 2 internal motors with tacho, RGB light, tilt sensor, current/voltage sensors |
| Two Port Hub / City Hub (88009) | `TwoPortHub` | "Hub" | 2 external ports, RGB light, current/voltage sensors |
| Technic Medium Hub (88012) | `TechnicMediumHub` | "Technic Hub" | 4 external ports, RGB light, 2 temperature sensors, accelerometer, gyro, tilt, gesture sensors |
| Duplo Train Base (10874) | `DuploTrainBaseHub` | "Train Base" | Motor, speaker, RGB light, color sensor, speedometer, voltage sensor |
| Mario Hub (71360) | `MarioHub` | "Mario" | Accelerometer, tag sensor, pants sensor, debug interface, voltage sensor |

## Supported device classes

All devices are in the `LegoBluetooth.Device` namespace with binary mode data based on the [sharpbrick documentation](https://github.com/sharpbrick/docs/tree/master):

- `Current` — Current sensor
- `Voltage` — Voltage sensor
- `RgbLight` — RGB LED light
- `MoveHubInternalMotor` — Internal motor with tacho (Move Hub)
- `MoveHubTiltSensor` — Tilt sensor (Move Hub)
- `MoveHub0x46` — Unknown internal device (Move Hub)
- `TechnicMediumHubAccelerometer` — 3-axis accelerometer (Technic Medium Hub)
- `TechnicMediumHubGyroSensor` — Gyro sensor (Technic Medium Hub)
- `TechnicMediumHubTiltSensor` — Tilt sensor (Technic Medium Hub)
- `TechnicMediumHubTemperatureSensor` — Temperature sensor (Technic Medium Hub)
- `TechnicMediumHubGestureSensor` — Gesture sensor (Technic Medium Hub)
- `DuploTrainBaseMotor` — Train motor (Duplo Train Base)
- `DuploTrainBaseSpeaker` — Speaker (Duplo Train Base)
- `DuploTrainBaseColorSensor` — Color sensor (Duplo Train Base)
- `DuploTrainBaseSpeedometer` — Speedometer (Duplo Train Base)
- `MarioHubAccelerometer` — Accelerometer (Mario Hub)
- `MarioHubTagSensor` — Tag/barcode sensor (Mario Hub)
- `MarioHubPants` — Pants sensor (Mario Hub)
- `MarioHubDebug` — Debug interface (Mario Hub)

## Implemented protocol messages

All message types from the [LEGO BLE Wireless Protocol 3.0.00](https://lego.github.io/lego-ble-wireless-protocol-docs/index.html) are implemented:

| Message | Type | Direction | Description |
|---|---|---|---|
| Hub Property (0x01) | `HubPropertyMessage` | Both | Get/set hub properties (name, FW version, battery, etc.) |
| Hub Action (0x02) | `HubActionMessage` | Both | Hub actions (disconnect, shutdown, etc.) |
| Hub Alert (0x03) | `HubAlertMessage` | Both | Hub alerts (low voltage, high current, etc.) |
| Hub Attached I/O (0x04) | `HubAttachedIOMessage` | Device→Host | Announce attached/detached devices on ports |
| Error (0x05) | `ErrorMessage` | Device→Host | Generic error responses |
| HW Network (0x08) | `HWNetworkMessage` | Both | Hardware network commands |
| Port Information Request (0x21) | `PortInformationRequestMessage` | Host→Device | Request port mode/combination info |
| Port Mode Information Request (0x22) | `PortModeInformationRequestMessage` | Host→Device | Request detailed mode info (name, range, format, etc.) |
| Port Input Format Setup Single (0x41) | `PortInputFormatSetupSingleMessage` | Host→Device | Subscribe to single-mode notifications |
| Port Input Format Setup Combined (0x42) | `PortInputFormatSetupCombinedModeMessage` | Host→Device | Subscribe to combined-mode notifications |
| Port Information (0x43) | `PortInformationMessage` | Device→Host | Port mode and combination details |
| Port Mode Information (0x44) | `PortModeInformationMessage` | Device→Host | Detailed mode information |
| Port Value Single (0x45) | `PortValueSingleMessage` | Device→Host | Single-mode sensor value notifications |
| Port Value Combined (0x46) | `PortValueCombinedModeMessage` | Device→Host | Combined-mode sensor value notifications |
| Port Input Format Single (0x47) | `PortInputFormatSingleMessage` | Device→Host | Confirm input format setup |
| Port Input Format Combined (0x48) | `PortInputFormatCombinedModeMessage` | Device→Host | Confirm combined input format setup |
| Virtual Port Setup (0x61) | `VirtualPortSetupMessage` | Host→Device | Create/delete virtual ports |
| Port Output Command (0x81) | `PortOutputCommandMessage` | Host→Device | Motor and output commands |
| Port Output Command Feedback (0x82) | `PortOutputCommandFeedbackMessage` | Device→Host | Command execution feedback |
| Go Into Boot Mode (0x10) | `GoIntoBootModeMessage` | Host→Device | Enter bootloader mode |

## Usage for .NET nanoFramework

The `LegoDevice` project is the main application that runs on an ESP32 with PSRAM and BLE support.

### Browser remote

The `Remote` project connects to LEGO Wireless Protocol hubs and displays attached I/O ports. It provides steady, step and full-power controls for recognized motors, a color selector for hub LEDs, and a raw hexadecimal protocol console for other supported commands. Hub and port capabilities differ; the raw console does not provide automatic motor stopping.

1. Use an ESP32 with PSRAM and nanoFramework firmware supporting BLE central, Wi-Fi and the internal filesystem. Configure the device's Wi-Fi credentials and automatic reconnection using the nanoFramework device tools before starting the project.
2. Set `Remote` as the startup project and deploy it. Its root-level HTML, CSS and JavaScript files are deployed to the root of `I:` by normal content deployment; no deployment path override is needed.
3. Open the IP address printed in the debug output in a browser on the same network. Turn on a hub, scan, and select it. **Automatic** motor controls show train controls for a detected train motor (including DUPLO) and Standard controls for other motors, even when they share a hub. You can override this with **Standard** or **Train**. In Standard steady mode, each direction click adjusts requested motor power by 10%; in step mode, each click requests a 250 ms pulse at 50% power, not a measured angle; full-power mode requests 100% in the selected direction. Train controls provide full reverse, stop, full forward and a signed power slider. The slider applies when released, and shows requested power rather than measured speed.

Scan and connect additional hubs, then choose one in **Control connected hub**. The others remain connected and their motors continue running when you switch; use **Stop all motors** to stop every hub. Scanning or connecting another hub first requests a stop for all controlled motors, and leaving the page also requests a stop. Changing controls or mode, or a change to the reported motor attachments, stops the selected hub's motors; changes to other devices do not. The number of simultaneous connections depends on firmware configuration and available ESP32 memory.

When Automatic or Train controls are selected and a DUPLO speaker is detected, sound buttons send brake, departure, water refill, horn and steam commands to its reported port. The first sound after speaker setup waits one second before playing; later sounds reuse the setup. Actual sounds may vary by train. These commands are based on community implementations and have not been compared with commands captured from the LEGO app. Other hubs do not gain DUPLO sounds by selecting Train controls.

To update only the page resources after deploying the current application, run this from the repository root with nanoff v3, replacing `COM4` with the device's port:

```powershell
nanoff deploy file .\Remote\deploy.json serialport COM4 verbosity diag
```

The source paths in the JSON are relative to the current working directory. This replaces the page files on `I:` without flashing firmware or deploying assemblies. Check the output for errors for each file.
If the application started before all files were present, restart the ESP32 after deploying them.

The ESP32 makes a best-effort stop after a step or after two seconds without steady or full-power updates. A delayed or failed BLE write can change the pulse duration, and no stop command can reach a disconnected hub. Keep the model in a safe area. Received notifications are decoded in the browser alongside their raw bytes. Frequent DUPLO color sensor messages are sampled in the notification history to reduce traffic; the latest reading is still retained. Sensor values remain raw unless their mode and format are known; the notification buffer is bounded and the page reports missed messages.

The page reports when it requests a motor stop because the page lost focus, a hub disconnected, a motor attachment changed, or a motor request failed. Motor requests time out after 1.5 seconds. The ESP32 debug output identifies slow HTTP requests, request bodies and replies, motor BLE lock waits, slow BLE writes, socket error codes and paths, and watchdog stops; a socket error can also occur if the browser closed a request before the reply.

State polls receive a short response when nothing has changed, or incremental readings, properties and notifications when possible. If notifications overflow the buffer, the page reports the gap and receives the latest readings without rebuilding the whole snapshot. A hub or port layout change or an application restart triggers a full snapshot. For a slow state request, the debug output reports the response type (and the reason for a full snapshot), size, and separate state-building and reply times. Deploy both the application and page resources when updating this feature, then refresh the page.

While the page is open, it requests hub details and configures readable voltage, current and DUPLO color sensors in mode 0. Voltage and current sensor readings are scaled using the hub's reported ranges, format and units; missing or unsupported data is not guessed. The hub's direct voltage property, when available, is a snapshot taken at request time. Automatic queries pause while a controlled motor is active, and can change those sensors' current input modes. Other sensor modes are not automatically decoded. Select a color and press **Set color** on a hub LED to send it to the reported port. Many hub LEDs are output-only, so the selected color is not confirmation of the current color; a reading is shown only if the hub exposes and reports a readable color mode.

If connection or service discovery fails, ensure the hub is awake and not connected to another controller, then scan again. Restart the ESP32 if a previous connection attempt left its BLE stack unresponsive.

If the page shows a connected hub but no devices or notifications, open `/state` on the same ESP32 address to inspect the raw connection, port and message rows. The notification sequence is cumulative across connections. A state request that times out is retried by the page; a connected state without message rows may instead indicate that BLE notifications are not reaching the ESP32.

The HTTP interface has no authentication or encryption: use it only on a trusted, isolated network. Anyone on that network can send commands. The ESP32 must have enough memory for Wi-Fi and BLE to run together.

### Running the emulator

1. Flash the ESP32 with [nanoFramework firmware](https://github.com/nanoframework/nf-interpreter) with Bluetooth support.
2. Open the solution in Visual Studio with the nanoFramework extension installed.
3. In `LegoDevice/Program.cs`, uncomment the hub type you want to emulate:

```csharp
// Uncomment the hub you want to emulate:
//var hub = CreateMoveHub(bluetooth);
//var hub = CreateTwoPortHub(bluetooth);
//var hub = CreateTechnicMediumHub(bluetooth);
var hub = CreateDuploTrainBaseHub(bluetooth);
//var hub = CreateMarioHub(bluetooth);
```

4. Deploy and run on the ESP32 device.
5. The device will advertise as a LEGO hub over BLE. Use the official LEGO app or any compatible host application to connect.

### Handling motor commands

Subscribe to the `OnPortOutputCommand` event to receive motor and output commands from the host:

```csharp
hub.OnPortOutputCommand += (PortOutputCommandMessage msg) =>
{
    Debug.WriteLine($"Motor command: Port={msg.PortID}, SubCommand={msg.SubCommand}");
    // Drive your actual hardware here
};
```

### Sensor notifications

The hub emulator automatically:
- Sends periodic sensor value notifications (0x45) every 500ms for subscribed ports.
- Simulates motor speed ramping with gradual acceleration/deceleration.
- Reports voltage and current values every 2 seconds.
- Sends correct port output command feedback (0x82) with `Idle | BufferEmptyCommandCompleted` so the host application continues sending commands.

### Memory management

On nanoFramework targets, the emulator periodically calls `nanoFramework.Runtime.Native.GC.Run(true)` to reclaim memory on constrained devices. Direct byte array construction is used instead of message object serialization to minimize allocations.

## Usage for .NET

The protocol message classes in `LegoBluetoothCommon` can be used in any .NET application to encode and decode LEGO BLE protocol messages. The .NET Standard 2.0 library in `LegoBluetoothDotnet` packages these classes as `LegoBluetooth.Common`. Both the decoder and .NET tests reference this library.

### Decoding messages

```csharp
byte[] data = new byte[] { 0x0F, 0x00, 0x04, 0x00, 0x01, 0x27, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x10 };
CommonMessageHeader header = CommonMessageHeader.Decode(data);
// header.MessageType will be MessageType.HubAttachedIO
HubAttachedIOMessage msg = new HubAttachedIOMessage(data);
// msg.PortID, msg.IOTypeID, etc.
```

### Running the tests

The `DotnetLegoBluetoothTest` project contains 143 unit tests covering all message types:

```
dotnet test DotnetLegoBluetoothTest/DotnetLegoBluetoothTest.csproj
```

## CI/CD and NuGet releases

[GitHub Actions](./.github/workflows/ci.yml) builds every .NET and nanoFramework project in Release mode on Windows, runs the .NET tests and dependency-updater checks, and uploads NuGet packages and TRX test results. nanoFramework tests are compiled, but running them still requires a device or emulator.

Two packages are produced:

| Package | Contents |
|---|---|
| `LegoBluetooth.Common` | .NET Standard 2.0 protocol, device and hub classes. |
| `nanoFramework.LegoBluetooth` | Protocol classes and the nanoFramework Bluetooth transport, including deployment `.pe` and `.pdbx` files. |

Both packages embed [images/logo.png](./images/logo.png) as their NuGet icon, using the same logo as [LegoInfrared](https://github.com/Ellerbach/LegoInfrared).

Branch and pull-request builds create downloadable `1.0.0-ci.<run number>` packages, without publishing them. To publish a release:

1. Create the `nuget` GitHub environment in **Settings > Environments**. Configure required reviewers if releases should need approval, and optionally restrict deployment tags to `v*`.
2. Add an Actions secret named `NUGET_USER` to that environment (or the repository). Its value must be your NuGet.org username/profile name, not your email address or GitHub username.
3. On NuGet.org, open **Trusted Publishing** and add GitHub policies with **Repository Owner:** `Ellerbach`, **Repository:** `LegoBluetooth`, **Workflow File:** `ci.yml` (file name only), and **Environment:** `nuget`. Select the owner of the packages; when selecting an organization, the user named by `NUGET_USER` must be an active member. Scope the policies to `LegoBluetooth.Common` and `nanoFramework.LegoBluetooth` (use one policy per exact package ID), allowing new versions and, if needed, new packages. Existing packages must be owned by the selected owner; new package IDs must be available.
4. If repository or organization Actions settings restrict allowed actions, allow `NuGet/login@v1`. The publish job grants `id-token: write` for OIDC; the build job keeps read-only permissions.
5. Push a version tag such as `v1.0.0` or `v1.1.0-preview.1`. CI builds and tests that commit, packages both libraries with the tag version, and publishes them to NuGet.org only after the build succeeds. Re-running a release skips already published versions.

Publishing uses [NuGet Trusted Publishing](https://learn.microsoft.com/en-us/nuget/nuget-org/trusted-publishing): `NuGet/login` exchanges the GitHub OIDC token for a short-lived API key immediately before pushing both packages. No long-lived `NUGET_API_KEY` secret is used; remove the old secret and revoke its key after verifying the first successful trusted publish. A policy pending full activation must publish within its seven-day activation window, or be reactivated before retrying.

Local packaging after a Release build (Visual Studio with nanoFramework build components, .NET SDK, and `nuget.exe` on `PATH` are required):

```powershell
dotnet pack .\LegoBluetoothDotnet\LegoBluetoothDotnet.csproj --configuration Release -p:PackageVersion=1.0.0 --output .\artifacts\packages
.\.github\scripts\Pack-NanoFramework.ps1 -Version 1.0.0
```

### Dependency updates

[Dependabot](./.github/dependabot.yml) opens weekly grouped updates for standard .NET NuGet dependencies and GitHub Actions. nanoFramework `.nfproj` projects are not supported by Dependabot, so a [separate weekly workflow](./.github/workflows/dependencies.yml) updates their stable NuGet versions and matching assembly reference paths together.

The nanoFramework updater uses `GITHUB_TOKEN` by default. Pull requests it creates or updates trigger CI runs that require approval from someone with write access before they start. To run CI without approval, optionally add a repository Actions secret named `DEPENDENCY_UPDATE_TOKEN`: a fine-grained personal access token with access to this repository and **Contents: read/write** and **Pull requests: read/write** permissions. Ensure repository Actions policy permits pull-request creation. The workflow can also be run manually from the Actions tab.

Dependency PRs are not automatically merged. Review build results and nanoFramework firmware/native assembly compatibility before merging; major updates or new transitive dependencies may require manual migration. The updater keeps `nanoFramework.Runtime.Events` on 1.x while a project uses a 1.x core library, because events 2.x requires core 2.x. Package metadata is generated from the library's `packages.config`, so release dependencies stay synchronized.

Run the nanoFramework updater locally with:

```powershell
.\.github\scripts\Update-NanoFrameworkDependencies.ps1
```

### Visual Studio task-host errors

When C# Dev Kit enables its project-data build hook, Visual Studio's MSBuild can report that the .NET Runtime Task Host could not be found for every nanoFramework project (see [dotnet/roslyn#86756](https://github.com/dotnet/roslyn/issues/86756)). These projects are not supported by that hook, so `Directory.Build.props` disables it for normal nanoFramework builds using .NET Framework MSBuild. This does not disable normal .NET project builds or explicit project-data requests. If the error persists, inspect the detailed Build output to identify the failing task and update or repair the relevant Visual Studio or C# Dev Kit installation.

The decoder currently targets the out-of-support .NET 7 runtime; CI installs its SDK explicitly without changing the application's target framework.

## Completed work

- [x] Implement all protocol message types (encoding and decoding)
- [x] Implement Hub Attached I/O for all hub types
- [x] Implement the Port Information request and responses (0x21/0x43)
- [x] Implement the Port Mode Information request and responses (0x22/0x44)
- [x] Implement the Port Input Format request and responses (0x41/0x42/0x47/0x48)
- [x] Implement the notification for sensor value changes (0x45/0x46)
- [x] Implement the notifications for alerts (0x03)
- [x] Implement the Port Output Command and feedback (0x81/0x82)
- [x] Implement the HW Network messages (0x08)
- [x] Implement the Virtual Port Setup (0x61)
- [x] Implement 5 hub types (MoveHub, TwoPortHub, TechnicMediumHub, DuploTrainBaseHub, MarioHub)
- [x] Implement 20 device classes with binary mode data
- [x] Motor simulation with speed ramping
- [x] Periodic sensor notifications via timer
- [x] Memory management for constrained nanoFramework devices
- [x] 143 unit tests covering all message types

## Known limitations

- Generics and async patterns are not supported on nanoFramework, so the implementation uses synchronous patterns.
- The emulator simulates sensor values; actual hardware integration requires handling the `OnPortOutputCommand` event.
- ESP32 modules without PSRAM may not have sufficient memory for the BLE stack.

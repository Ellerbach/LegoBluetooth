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

Dependency PRs are not automatically merged. Review build results and nanoFramework firmware/native assembly compatibility before merging; major updates or new transitive dependencies may require manual migration. Package metadata is generated from the library's `packages.config`, so release dependencies stay synchronized.

Run the nanoFramework updater locally with:

```powershell
.\.github\scripts\Update-NanoFrameworkDependencies.ps1
```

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

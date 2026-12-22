// Licensed to Laurent Ellerbach under one or more agreements.
// Laurent Ellerbach licenses this file to you under the MIT license.

using System;
using System.Collections;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using LegoBluetooth;
using nanoFramework.Device.Bluetooth;
using nanoFramework.Device.Bluetooth.Advertisement;
using nanoFramework.Device.Bluetooth.GenericAttributeProfile;
using nanoFramework.Networking;

namespace Remote
{
    public class Program
    {
        private static readonly object StateLock = new object();
        private static readonly object WriteLock = new object();
        private static readonly BluetoothLEAdvertisementWatcher Watcher = new BluetoothLEAdvertisementWatcher();
        private static readonly ArrayList Found = new ArrayList();
        private static readonly ArrayList Connections = new ArrayList();
        private static Program Active = new Program();
        private static long NextConnectionVersion;
        private static long StateRevision = 1;
        private static long LayoutRevision = 1;
        private static readonly string StateEpoch = Guid.NewGuid().ToString();
        private readonly int[] Ports = new int[256];
        private readonly byte[] AttachedPorts = new byte[256];
        private readonly long[] PortVersions = new long[256];
        private readonly PortDetails[] Details = new PortDetails[256];
        private readonly string[] Properties = new string[26];
        private readonly long[] PropertyVersions = new long[26];
        private readonly long[] MotorDeadlines = new long[256];
        private readonly string[] Notifications = new string[16];
        private static readonly string[] WebFiles = { "index.html", "style.css", "base.js", "values.js", "query.js", "decode.js", "motor.js", "train.js", "ui.js" };
        private long _notificationSequence;
        private int _notificationCount;
        private BluetoothLEDevice _device;
        private GattCharacteristic _characteristic;
        private string _name = "";
        private ulong _address;
        private BluetoothAddressType _addressType;
        private long _connectionVersion;
        private long _portVersion;
        private int _attachedPortCount;
        private int _activeMotorCount;
        private long _nextMotorCheck;
        private static Timer _watchdog;

        private class PortDetails
        {
            public string Information;
            public string RawRange;
            public string SiRange;
            public string Symbol;
            public string Format;
            public string Input;
            public string Value;
            public long ValueSequence;
            public long LastValueNotification;
            public long Revision;
            public long SoundReadyAt;
            public long SoundFormatVersion;
        }

        private class Hub
        {
            public ulong Address;
            public BluetoothAddressType AddressType;
            public string Name;
        }

        private Program()
        {
            for (int i = 0; i < Ports.Length; i++) Ports[i] = -1;
        }

        public static void Main()
        {
            foreach (string file in WebFiles)
            {
                if (!File.Exists(@"I:\" + file))
                {
                    Debug.WriteLine(@"Missing I:\" + file + ". Deploy the project content to internal storage.");
                    return;
                }
            }

            var timeout = new CancellationTokenSource(60000);
            if (!WifiNetworkHelper.Reconnect(token: timeout.Token))
            {
                Debug.WriteLine("Wi-Fi connection failed: " + WifiNetworkHelper.Status);
                return;
            }

            Watcher.ScanningMode = BluetoothLEScanningMode.Active;
            Watcher.Received += OnAdvertisement;
            _watchdog = new Timer(CheckMotors, null, 100, 100);
            var listener = new HttpListener("http", 80);
            listener.Start();
            Debug.WriteLine("Remote: http://" + NetworkInterface.GetAllNetworkInterfaces()[0].IPv4Address + "/");

            while (true)
            {
                HttpListenerContext context = null;
                string path = null;
                long started = 0;
                try
                {
                    context = listener.GetContext();
                    started = DateTime.UtcNow.Ticks;
                    path = context.Request.RawUrl;
                    Active.HandleRequest(context);
                    long elapsed = (DateTime.UtcNow.Ticks - started) / TimeSpan.TicksPerMillisecond;
                    if (elapsed >= 500 && path != "/scan" && path != "/connect")
                        Debug.WriteLine("Slow HTTP " + path + ": " + elapsed + " ms");
                }
                catch (SocketException ex)
                {
                    long elapsed = started == 0 ? 0 : (DateTime.UtcNow.Ticks - started) / TimeSpan.TicksPerMillisecond;
                    Debug.WriteLine("HTTP connection failed: " + (path ?? "(request)") + ", socket " + ex.ErrorCode +
                        ", " + elapsed + " ms: " + ex.Message);
                    if (context != null) AbortResponse(context);
                }
                catch (Exception ex)
                {
                    Debug.WriteLine("HTTP error: " + ex.Message);
                    if (context != null)
                    {
                        try
                        {
                            if (!context.Response.HasStarted)
                                Reply(context, 500, "text/plain", Encoding.UTF8.GetBytes("Request failed: " + ex.Message));
                        }
                        catch (SocketException replyError)
                        {
                            Debug.WriteLine("HTTP reply error: " + replyError.Message);
                            AbortResponse(context);
                        }
                        catch (Exception replyError) { Debug.WriteLine("HTTP reply error: " + replyError.Message); }
                    }
                }
                finally
                {
                    if (context != null)
                    {
                        try { context.Close(); }
                        catch (Exception closeError) { Debug.WriteLine("HTTP context cleanup failed: " + closeError.Message); }
                    }
                }
            }
        }

        private static void AbortResponse(HttpListenerContext context)
        {
            // Close() can try to send headers again after a failed write; dispose instead.
            try { ((IDisposable)context.Response).Dispose(); }
            catch (Exception closeError) { Debug.WriteLine("HTTP response cleanup failed: " + closeError.Message); }
        }

        private void HandleRequest(HttpListenerContext context)
        {
            string path = context.Request.RawUrl;
            if (context.Request.HttpMethod == "GET")
            {
                for (int i = 0; i < WebFiles.Length; i++)
                {
                    if (path != "/" + WebFiles[i] && !(i == 0 && path == "/")) continue;
                    string file = @"I:\" + WebFiles[i];
                    if (!File.Exists(file))
                    {
                        Debug.WriteLine("Missing web resource: " + file);
                        ReplyText(context, 404, "Missing web resource: " + file);
                    }
                    else
                    {
                        string contentType = i == 0 ? "text/html; charset=utf-8" :
                            i == 1 ? "text/css; charset=utf-8" : "application/javascript; charset=utf-8";
                        Reply(context, 200, contentType, File.ReadAllBytes(file));
                    }
                    return;
                }
            }

            if (context.Request.HttpMethod == "GET" && path == "/state")
            {
                long started = DateTime.UtcNow.Ticks;
                string stateKind;
                string state = StateSince(context.Request.Headers["X-Lego-State"],
                    context.Request.Headers["X-Lego-Layout"], context.Request.Headers["X-Lego-Version"],
                    context.Request.Headers["X-Lego-Sequence"], context.Request.Headers["X-Lego-Gaps"] == "1", out stateKind);
                long built = DateTime.UtcNow.Ticks;
                ReplyText(context, 200, state);
                long elapsed = (DateTime.UtcNow.Ticks - started) / TimeSpan.TicksPerMillisecond;
                if (elapsed >= 500)
                    Debug.WriteLine("State (" + stateKind + "): " + state.Length + " chars, build " +
                        ((built - started) / TimeSpan.TicksPerMillisecond) + " ms, reply " +
                        ((DateTime.UtcNow.Ticks - built) / TimeSpan.TicksPerMillisecond) + " ms");
                return;
            }

            if (context.Request.HttpMethod != "POST" || context.Request.Headers["X-Lego-Remote"] != "1")
            {
                ReplyText(context, 400, "Invalid request");
                return;
            }

            long bodyStarted = DateTime.UtcNow.Ticks;
            string body = ReadBody(context.Request);
            long bodyElapsed = (DateTime.UtcNow.Ticks - bodyStarted) / TimeSpan.TicksPerMillisecond;
            if (bodyElapsed >= 300) Debug.WriteLine("Slow HTTP body " + path + ": " + bodyElapsed + " ms");
            if (path == "/motor" || path == "/step" || path == "/sound" || path == "/sound/setup" || path == "/raw" ||
                path == "/query" || path == "/disconnect")
            {
                string requested = context.Request.Headers["X-Lego-Hub"];
                Program target = null;
                lock (StateLock)
                {
                    foreach (Program connection in Connections)
                        if (connection._connectionVersion.ToString() == requested) { target = connection; break; }
                }
                if (target == null) throw new InvalidOperationException("Hub connection is no longer available.");
                if (target != this) { target.HandleOperation(context, path, body); return; }
            }
            HandleOperation(context, path, body);
        }

        private void HandleOperation(HttpListenerContext context, string path, string body)
        {
            if (path == "/scan")
            {
                lock (StateLock) { Found.Clear(); StateRevision++; LayoutRevision++; }
                Watcher.Start();
                try { Thread.Sleep(5000); }
                finally { Watcher.Stop(); }
                ReplyText(context, 200, State());
            }
            else if (path == "/connect")
            {
                Hub hub;
                lock (StateLock)
                {
                    Hub selected = null;
                        foreach (Hub candidate in Found)
                            if (candidate.Address.ToString("X") == body) { selected = candidate; break; }
                    if (selected == null)
                    {
                        int index = int.Parse(body);
                        if (index < 0 || index >= Found.Count) throw new ArgumentException("Invalid hub selection.");
                        selected = (Hub)Found[index];
                    }
                    hub = selected;
                }
                lock (StateLock)
                {
                    foreach (Program connection in Connections)
                        if (connection._address == hub.Address && connection._addressType == hub.AddressType)
                            throw new InvalidOperationException("Hub is already listed. Select or disconnect it first.");
                }
                var next = new Program();
                next.Connect(hub);
                lock (WriteLock)
                {
                    lock (StateLock) { Connections.Add(next); Active = next; StateRevision++; LayoutRevision++; }
                }
                ReplyText(context, 200, next.State());
            }
            else if (path == "/disconnect")
            {
                Disconnect();
                lock (WriteLock)
                {
                    lock (StateLock)
                    {
                        Connections.Remove(this);
                        if (Active == this) Active = Connections.Count == 0 ? new Program() : (Program)Connections[0];
                        StateRevision++;
                        LayoutRevision++;
                    }
                }
                ReplyText(context, 200, Active.State());
            }
            else if (path == "/select")
            {
                Program selected = null;
                lock (StateLock)
                {
                    foreach (Program connection in Connections)
                        if (connection._connectionVersion.ToString() == body) { selected = connection; break; }
                    if (selected == null) throw new ArgumentException("Hub connection is no longer available.");
                    Active = selected;
                    StateRevision++;
                    LayoutRevision++;
                }
                ReplyText(context, 200, selected.State());
            }
            else if (path == "/motor" || path == "/step")
            {
                string[] values = body.Split(',');
                if (values.Length != 2) throw new ArgumentException("Expected port and power.");
                int port = int.Parse(values[0]);
                int power = int.Parse(values[1]);
                if (port < 0 || port > 255 || power < -100 || power > 100)
                    throw new ArgumentException("Motor port or power is out of range.");
                long waiting = DateTime.UtcNow.Ticks;
                long waitMs = 0;
                try
                {
                    lock (WriteLock)
                    {
                        waitMs = (DateTime.UtcNow.Ticks - waiting) / TimeSpan.TicksPerMillisecond;
                        lock (StateLock)
                        {
                            if (!IsMotor(Ports[port])) throw new ArgumentException("Port is not a supported motor.");
                            if (power != 0)
                            {
                                SetMotorDeadline(port, DateTime.UtcNow.Ticks +
                                    (path == "/step" ? TimeSpan.TicksPerMillisecond * 250 : TimeSpan.TicksPerSecond * 2));
                                if (_nextMotorCheck == 0 || MotorDeadlines[port] < _nextMotorCheck)
                                    _nextMotorCheck = MotorDeadlines[port];
                            }
                        }
                        Send(new PortOutputCommandMessage(0, (byte)port, StartupCompletionInfo.ExecuteImmediately,
                            SubCommandType.WriteDirectModeData, new byte[] { 0, unchecked((byte)power) }).ToByteArray());
                        if (power == 0) lock (StateLock) { SetMotorDeadline(port, 0); }
                    }
                }
                finally
                {
                    if (waitMs >= 300)
                        Debug.WriteLine("Motor BLE lock wait: hub " + _connectionVersion + ", port " + port + ", " + waitMs + " ms");
                }
                ReplyText(context, 200, "OK");
            }
            else if (path == "/sound/setup" || path == "/sound")
            {
                string[] values = body.Split(',');
                if (values.Length != (path == "/sound/setup" ? 2 : 3))
                    throw new ArgumentException(path == "/sound/setup" ?
                        "Expected speaker port and attachment version." : "Expected speaker port, attachment version and sound.");
                int port = int.Parse(values[0]);
                int sound = path == "/sound" ? int.Parse(values[2]) : 0;
                if (port < 0 || port > 255 || (path == "/sound" && sound != 3 && sound != 5 && sound != 7 && sound != 9 && sound != 10))
                    throw new ArgumentException("Invalid speaker port or sound.");
                bool setupNeeded = false;
                bool ready = false;
                long soundFormatVersion = 0;
                lock (WriteLock)
                {
                    lock (StateLock)
                    {
                        if (_characteristic == null || Ports[port] != 0x2a ||
                            PortVersions[port].ToString() != values[1] || Details[port] == null)
                            throw new ArgumentException("DUPLO speaker is no longer attached.");
                        long readyAt = Details[port].SoundReadyAt;
                        soundFormatVersion = Details[port].SoundFormatVersion;
                        ready = readyAt != 0 && DateTime.UtcNow.Ticks >= readyAt;
                        setupNeeded = path == "/sound/setup" && readyAt == 0;
                        if (path == "/sound" && !ready)
                            throw new InvalidOperationException("DUPLO speaker is not ready. Try the sound again.");
                    }
                    if (setupNeeded)
                    {
                        Send(new byte[] { 10, 0, 0x41, (byte)port, 1, 1, 0, 0, 0, 1 });
                        lock (StateLock)
                        {
                            if (_characteristic == null || Ports[port] != 0x2a ||
                                PortVersions[port].ToString() != values[1] || Details[port] == null ||
                                Details[port].SoundFormatVersion != soundFormatVersion)
                                throw new InvalidOperationException("DUPLO speaker changed during setup.");
                            // Allow the train to apply the format without blocking motor heartbeats.
                            Details[port].SoundReadyAt = DateTime.UtcNow.Ticks + TimeSpan.TicksPerSecond;
                        }
                    }
                    else if (path == "/sound")
                        Send(new byte[] { 8, 0, 0x81, (byte)port, 0x11, 0x51, 1, (byte)sound });
                }
                ReplyText(context, 200, path == "/sound/setup" ? (ready ? "ready" : "wait") : "OK");
            }
            else if (path == "/raw" || path == "/query")
            {
                string[] parts = body.Split(' ');
                if (parts.Length < 3 || parts.Length > 127) throw new ArgumentException("Raw command must contain 3 to 127 bytes.");
                byte[] bytes = new byte[parts.Length];
                for (int i = 0; i < bytes.Length; i++) bytes[i] = Convert.ToByte(parts[i], 16);
                if (bytes[0] != bytes.Length) throw new ArgumentException("The first byte must match the message length.");
                bool telemetryPaused = false;
                lock (WriteLock)
                {
                    if (path == "/query")
                    {
                        lock (StateLock) { telemetryPaused = _activeMotorCount != 0; }
                    }
                    if (!telemetryPaused && bytes.Length >= 4 && (bytes[2] == 0x41 || bytes[2] == 0x42 || bytes[2] == 0x81))
                    {
                        lock (StateLock)
                        {
                            PortDetails details = Details[bytes[3]];
                            if (details != null)
                            {
                                if (bytes[2] == 0x41 || bytes[2] == 0x42)
                                {
                                    details.Input = null; details.Value = null; details.Revision = ++StateRevision;
                                }
                                if (Ports[bytes[3]] == 0x2a) details.SoundReadyAt = 0;
                            }
                        }
                    }
                    if (!telemetryPaused) Send(bytes);
                }
                if (telemetryPaused) { ReplyText(context, 409, "Telemetry paused while a motor is active."); return; }
                ReplyText(context, 200, "OK");
            }
            else
            {
                ReplyText(context, 404, "Not found");
            }
        }

        private static string ReadBody(HttpListenerRequest request)
        {
            if (request.ContentLength64 < 0 || request.ContentLength64 > 512)
                throw new ArgumentException("Request body must be at most 512 bytes.");
            int length = (int)request.ContentLength64;
            byte[] data = new byte[length];
            int offset = 0;
            while (offset < length)
            {
                int read = request.InputStream.Read(data, offset, length - offset);
                if (read == 0) throw new IOException("Incomplete request body.");
                offset += read;
            }
            return Encoding.UTF8.GetString(data, 0, data.Length);
        }

        private static void ReplyText(HttpListenerContext context, int status, string text)
        {
            Reply(context, status, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes(text));
        }

        private static void Reply(HttpListenerContext context, int status, string contentType, byte[] data)
        {
            context.Response.StatusCode = status;
            context.Response.ContentType = contentType;
            context.Response.Headers.Add("Cache-Control", "no-store");
            context.Response.ContentLength64 = data.Length;
            long started = DateTime.UtcNow.Ticks;
            try
            {
                context.Response.OutputStream.Write(data, 0, data.Length);
                context.Response.Close();
            }
            finally
            {
                long elapsed = (DateTime.UtcNow.Ticks - started) / TimeSpan.TicksPerMillisecond;
                if (elapsed >= 300) Debug.WriteLine("Slow HTTP reply " + context.Request.RawUrl + ": " + elapsed + " ms");
            }
        }

        private static void OnAdvertisement(BluetoothLEAdvertisementWatcher sender, BluetoothLEAdvertisementReceivedEventArgs args)
        {
            bool matches = false;
            foreach (Guid uuid in args.Advertisement.ServiceUuids)
                if (uuid.Equals(BluetoothAdvertisingData.HubService)) matches = true;
            if (!matches) return;
            lock (StateLock)
            {
                foreach (Hub hub in Found)
                    if (hub.Address == args.BluetoothAddress && hub.AddressType == args.BluetoothAddressType) return;
                if (Found.Count < 32)
                {
                    Found.Add(new Hub { Address = args.BluetoothAddress, AddressType = args.BluetoothAddressType, Name = args.Advertisement.LocalName });
                    StateRevision++;
                    LayoutRevision++;
                }
            }
        }

        private void Connect(Hub hub)
        {
            _address = hub.Address;
            _addressType = hub.AddressType;
            BluetoothLEDevice device = BluetoothLEDevice.FromBluetoothAddress(hub.Address, hub.AddressType);
            if (device == null) throw new InvalidOperationException("Could not open the selected hub.");
            lock (StateLock) { _device = device; }
            try
            {
                GattDeviceServicesResult services;
                try
                {
                    services = device.GetGattServicesForUuid(BluetoothAdvertisingData.HubService);
                }
                catch (NullReferenceException ex)
                {
                    throw new InvalidOperationException("BLE service discovery failed. Wake the hub and scan again.", ex);
                }
                if (services.Status != GattCommunicationStatus.Success || services.Services.Length == 0)
                    throw new InvalidOperationException("LEGO service not available. Wake the hub and scan again.");
                var characteristics = services.Services[0].GetCharacteristicsForUuid(BluetoothAdvertisingData.HubCharacteristic);
                if (characteristics.Status != GattCommunicationStatus.Success || characteristics.Characteristics.Length == 0)
                    throw new InvalidOperationException("LEGO characteristic not available.");
                var characteristic = characteristics.Characteristics[0];
                lock (StateLock)
                {
                    _characteristic = characteristic;
                    _name = string.IsNullOrEmpty(hub.Name) ? hub.Address.ToString("X") : hub.Name;
                    _connectionVersion = ++NextConnectionVersion;
                    StateRevision++;
                    LayoutRevision++;
                }
                device.ConnectionStatusChanged += OnConnectionChanged;
                characteristic.ValueChanged += OnValueChanged;
                var result = characteristic.WriteClientCharacteristicConfigurationDescriptorWithResult(GattClientCharacteristicConfigurationDescriptorValue.Notify);
                if (result.Status != GattCommunicationStatus.Success)
                    throw new InvalidOperationException("Could not subscribe to hub notifications.");
                lock (WriteLock) { Send(new byte[] { 5, 0, 1, 1, 5 }); }
            }
            catch
            {
                try { Disconnect(); }
                catch (Exception ex) { Debug.WriteLine("BLE connection cleanup failed: " + ex.Message); }
                throw;
            }
        }

        private void OnConnectionChanged(object sender, EventArgs args)
        {
            var device = (BluetoothLEDevice)sender;
            if (device.ConnectionStatus == BluetoothConnectionStatus.Disconnected)
            {
                lock (StateLock)
                {
                    if (_device != device) return;
                    _characteristic = null;
                    _name = "";
                    ClearHubState();
                }
            }
        }

        private void OnValueChanged(GattCharacteristic sender, GattValueChangedEventArgs args)
        {
            var data = new byte[args.CharacteristicValue.Length];
            DataReader.FromBuffer(args.CharacteristicValue).ReadBytes(data);
            lock (StateLock)
            {
                if (sender != _characteristic) return;
                StateRevision++;
                string message = BitConverter.ToString(data);
                int header = 1;
                int length = data.Length == 0 ? 0 : data[0];
                if (data.Length > 0 && (length & 0x80) != 0)
                {
                    length = data.Length < 4 ? -1 : (length & 0x7f) | (data[1] << 7);
                    header = 2;
                }
                int type = header + 1;
                int payload = header + 2;
                bool valid = length == data.Length && data.Length >= payload;
                bool retain = true;
                if (valid && data[type] == 0x45 && data.Length > payload + 1 &&
                    Ports[data[payload]] == 0x2b && Details[data[payload]] != null)
                {
                    PortDetails sensor = Details[data[payload]];
                    long now = DateTime.UtcNow.Ticks;
                    if (sensor.LastValueNotification != 0 && now >= sensor.LastValueNotification &&
                        now - sensor.LastValueNotification < TimeSpan.TicksPerSecond)
                        retain = false;
                    else
                        sensor.LastValueNotification = now;
                }
                if (retain)
                {
                    _notificationSequence++;
                    Notifications[(int)((_notificationSequence - 1) % Notifications.Length)] = message;
                    if (_notificationCount < Notifications.Length) _notificationCount++;
                }
                if (!valid) return;
                if (data[type] == 1 && data.Length > payload + 2 && data[payload + 1] == 6 &&
                    data[payload] < Properties.Length)
                {
                    Properties[data[payload]] = message;
                    PropertyVersions[data[payload]] = StateRevision;
                }
                if (data.Length > payload + 2 && data[type] == 1 && data[payload] == 1 && data[payload + 1] == 6)
                {
                    string name = Encoding.UTF8.GetString(data, payload + 2, data.Length - payload - 2);
                    if (_name != name) { _name = name; LayoutRevision++; }
                }
                if (data.Length >= payload + 2 && data[type] == 4)
                {
                    int port = data[payload];
                    if (data[payload + 1] == 0)
                    {
                        if (Ports[port] >= 0) RemoveAttachedPort(port);
                        Ports[port] = -1; SetMotorDeadline(port, 0); Details[port] = null; LayoutRevision++;
                    }
                    else if ((data[payload + 1] == 1 && data.Length >= payload + 12) ||
                             (data[payload + 1] == 2 && data.Length >= payload + 6))
                    {
                        if (Ports[port] < 0) AddAttachedPort(port);
                        Ports[port] = data[payload + 2] | (data[payload + 3] << 8);
                        LayoutRevision++;
                        PortVersions[port] = ++_portVersion;
                        int io = Ports[port];
                        Details[port] = io == 0x14 || io == 0x15 || io == 0x17 || io == 0x2a || io == 0x2b ? new PortDetails() : null;
                    }
                }
                if (data.Length > payload && Details[data[payload]] != null)
                {
                    PortDetails details = Details[data[payload]];
                    if (data[type] == 0x43 && data.Length >= payload + 8 && data[payload + 1] == 1)
                        details.Information = message;
                    else if (data[type] == 0x44 && data.Length >= payload + 3 && data[payload + 1] == 0)
                    {
                        int info = data[payload + 2];
                        if (info == 1 && data.Length == payload + 11) details.RawRange = message;
                        else if (info == 3 && data.Length == payload + 11) details.SiRange = message;
                        else if (info == 4 && data.Length > payload + 3) details.Symbol = message;
                        else if (info == 0x80 && data.Length == payload + 7) details.Format = message;
                    }
                    else if (data[type] == 0x47 && data.Length == payload + 7)
                    {
                        details.Input = message;
                        details.Value = null;
                        if (Ports[data[payload]] == 0x2a && data[payload + 1] != 1)
                        {
                            details.SoundReadyAt = 0;
                            details.SoundFormatVersion++;
                        }
                    }
                    else if (data[type] == 0x48)
                    {
                        details.Input = null;
                        details.Value = null;
                        if (Ports[data[payload]] == 0x2a)
                        {
                            details.SoundReadyAt = 0;
                            details.SoundFormatVersion++;
                        }
                    }
                    else if (data[type] == 0x45 && data.Length > payload + 1 && details.Input != null)
                    {
                        details.Value = message;
                        details.ValueSequence = retain ? _notificationSequence : 0;
                    }
                    if (data[type] == 0x43 || data[type] == 0x44 || data[type] == 0x45 ||
                        data[type] == 0x47 || data[type] == 0x48)
                        details.Revision = StateRevision;
                }
            }
        }

        private void ClearHubState()
        {
            StateRevision++;
            LayoutRevision++;
            _nextMotorCheck = 0;
            _attachedPortCount = 0;
            _activeMotorCount = 0;
            for (int i = 0; i < Properties.Length; i++) Properties[i] = null;
            for (int i = 0; i < Ports.Length; i++)
            {
                Ports[i] = -1;
                MotorDeadlines[i] = 0;
                Details[i] = null;
            }
        }

        private void SetMotorDeadline(int port, long deadline)
        {
            if (MotorDeadlines[port] == 0 && deadline != 0) _activeMotorCount++;
            else if (MotorDeadlines[port] != 0 && deadline == 0) _activeMotorCount--;
            MotorDeadlines[port] = deadline;
        }

        private void AddAttachedPort(int port)
        {
            int index = _attachedPortCount;
            while (index > 0 && AttachedPorts[index - 1] > port)
            {
                AttachedPorts[index] = AttachedPorts[index - 1];
                index--;
            }
            AttachedPorts[index] = (byte)port;
            _attachedPortCount++;
        }

        private void RemoveAttachedPort(int port)
        {
            for (int i = 0; i < _attachedPortCount; i++)
                if (AttachedPorts[i] == port)
                {
                    _attachedPortCount--;
                    for (; i < _attachedPortCount; i++) AttachedPorts[i] = AttachedPorts[i + 1];
                    return;
                }
        }

        private void Disconnect()
        {
            lock (WriteLock)
            {
                BluetoothLEDevice old;
                string stopError = null;
                for (int i = 0; i < MotorDeadlines.Length; i++)
                {
                    if (MotorDeadlines[i] == 0) continue;
                    try
                    {
                        Send(new PortOutputCommandMessage(0, (byte)i, StartupCompletionInfo.ExecuteImmediately,
                            SubCommandType.WriteDirectModeData, new byte[] { 0, 0 }).ToByteArray());
                    }
                    catch (Exception ex)
                    {
                        stopError = "Motor stop failed on port " + i + ": " + ex.Message;
                        Debug.WriteLine(stopError);
                    }
                }
                lock (StateLock)
                {
                    old = _device;
                    _device = null;
                    _characteristic = null;
                    _name = "";
                    for (int i = 0; i < Notifications.Length; i++) Notifications[i] = null;
                    _notificationCount = 0;
                    ClearHubState();
                }
                if (old != null) old.Dispose();
                if (stopError != null) throw new InvalidOperationException(stopError);
            }
        }

        private void Send(byte[] data)
        {
            GattCharacteristic characteristic;
            lock (StateLock) { characteristic = _characteristic; }
            if (characteristic == null) throw new InvalidOperationException("No hub connected.");
            var writer = new DataWriter();
            writer.WriteBytes(data);
            long started = DateTime.UtcNow.Ticks;
            try
            {
                var result = characteristic.WriteValueWithResult(writer.DetachBuffer());
                if (result.Status != GattCommunicationStatus.Success)
                    throw new InvalidOperationException("BLE write failed: " + result.Status);
            }
            finally
            {
                long elapsed = (DateTime.UtcNow.Ticks - started) / TimeSpan.TicksPerMillisecond;
                if (elapsed >= 300)
                    Debug.WriteLine("Slow BLE write: hub " + _connectionVersion + ", message " + data[2] + ", " + elapsed + " ms");
            }
        }

        private static void CheckMotors(object state)
        {
            lock (WriteLock)
            {
                for (int i = 0; i < Connections.Count; i++)
                    ((Program)Connections[i]).CheckConnectionMotors();
            }
        }

        private void CheckConnectionMotors()
        {
            int after = -1;
            long next = 0;
            lock (StateLock)
            {
                if (_nextMotorCheck == 0 || _nextMotorCheck > DateTime.UtcNow.Ticks) return;
            }
            while (true)
            {
                int port = -1;
                long expiredDeadline = 0;
                lock (StateLock)
                {
                    long now = DateTime.UtcNow.Ticks;
                    for (int index = 0; index < _attachedPortCount; index++)
                    {
                        int candidate = AttachedPorts[index];
                        if (candidate <= after) continue;
                        long deadline = MotorDeadlines[candidate];
                        if (deadline == 0) continue;
                        if (deadline <= now) { port = candidate; after = candidate; expiredDeadline = deadline; break; }
                        if (next == 0 || deadline < next) next = deadline;
                    }
                }
                if (port < 0) break;
                try
                {
                    Send(new PortOutputCommandMessage(0, (byte)port, StartupCompletionInfo.ExecuteImmediately,
                        SubCommandType.WriteDirectModeData, new byte[] { 0, 0 }).ToByteArray());
                    lock (StateLock) { SetMotorDeadline(port, 0); }
                    Debug.WriteLine("Motor watchdog sent stop: hub " + _connectionVersion + ", port " + port);
                }
                catch (Exception ex)
                {
                    Debug.WriteLine("Motor stop failed on port " + port + ": " + ex.Message);
                    if (next == 0 || expiredDeadline < next) next = expiredDeadline;
                }
            }
            lock (StateLock) { _nextMotorCheck = next; }
        }

        private static bool IsMotor(int type)
        {
            return type == 1 || type == 2 || type == 0x26 || type == 0x27 || type == 0x29 || type == 0x2e;
        }

        private static string Safe(string value)
        {
            if (value == null) return "";
            var result = new StringBuilder(value.Length);
            foreach (char c in value)
                result.Append(c >= 32 && c <= 126 && c != '|' ? c : '?');
            return result.ToString();
        }

        private string State()
        {
            string kind;
            return StateSince(null, null, null, null, false, out kind);
        }

        private static void AppendReading(StringBuilder text, int port, PortDetails details)
        {
            text.Append("reading|").Append(port).Append("|").Append(details.Information ?? "").Append("|")
                .Append(details.RawRange ?? "").Append("|").Append(details.SiRange ?? "").Append("|")
                .Append(details.Symbol ?? "").Append("|").Append(details.Format ?? "").Append("|")
                .Append(details.Input ?? "").Append("|").Append(details.Value ?? "").Append("|")
                .Append(details.Value == null ? 0 : details.ValueSequence).Append("\n");
        }

        private void AppendMessages(StringBuilder text, long after)
        {
            text.Append("notifications|").Append(_notificationSequence).Append("\n");
            for (long sequence = after + 1; sequence <= _notificationSequence; sequence++)
                text.Append("message|").Append(sequence).Append("|")
                    .Append(Notifications[(int)((sequence - 1) % Notifications.Length)]).Append("\n");
        }

        private string StateSince(string knownRevision, string knownLayout, string knownVersion, string knownSequence, bool allowGaps, out string kind)
        {
            lock (StateLock)
            {
                string revision = StateEpoch + "-" + StateRevision;
                string layout = StateEpoch + "-" + LayoutRevision;
                long version = 0, sequence = 0;
                bool delta = knownLayout == layout && long.TryParse(knownVersion, out version) &&
                    long.TryParse(knownSequence, out sequence) && knownRevision == StateEpoch + "-" + knownVersion &&
                    version > 0 && version <= StateRevision && sequence >= 0 &&
                    sequence <= _notificationSequence && (allowGaps || sequence >= _notificationSequence - _notificationCount);
                if (delta)
                {
                    if (knownRevision == revision && sequence == _notificationSequence)
                    {
                        kind = "unchanged";
                        return "unchanged|" + revision + "\n";
                    }
                    kind = "delta";
                    var changes = new StringBuilder();
                    changes.Append("delta|").Append(layout).Append("|").Append(version).Append("|").Append(sequence).Append("\n");
                    changes.Append("revision|").Append(revision).Append("\nversion|").Append(StateRevision).Append("\n");
                    for (int i = 0; i < Properties.Length; i++)
                        if (Properties[i] != null && PropertyVersions[i] > version)
                            changes.Append("property|").Append(i).Append("|").Append(Properties[i]).Append("\n");
                    for (int index = 0; index < _attachedPortCount; index++)
                    {
                        int port = AttachedPorts[index];
                        if (Details[port] != null && Details[port].Revision > version)
                            AppendReading(changes, port, Details[port]);
                    }
                    long earliest = _notificationSequence - _notificationCount;
                    if (sequence < earliest)
                    {
                        changes.Append("missed|").Append(earliest + 1).Append("\n");
                        sequence = earliest;
                    }
                    AppendMessages(changes, sequence);
                    return changes.ToString();
                }
                if (knownLayout == null && knownRevision == revision)
                {
                    kind = "unchanged (legacy)";
                    return "unchanged|" + revision + "\n";
                }
                kind = knownRevision == null ? "full: no revision" :
                    knownLayout == null || knownVersion == null || knownSequence == null ? "full: missing delta headers" :
                    knownLayout != layout ? "full: layout changed" :
                    !long.TryParse(knownVersion, out version) || knownRevision != StateEpoch + "-" + knownVersion ||
                        version <= 0 || version > StateRevision ? "full: invalid version" :
                    !long.TryParse(knownSequence, out sequence) || sequence < 0 || sequence > _notificationSequence ?
                        "full: invalid cursor" : "full: notification gap";
                var text = new StringBuilder();
                text.Append("revision|").Append(revision).Append("\n");
                text.Append("layout|").Append(layout).Append("\nversion|").Append(StateRevision).Append("\n");
                text.Append("connected|").Append(_characteristic == null ? "0" : "1").Append("|").Append(Safe(_name)).Append("|").Append(_connectionVersion).Append("\n");
                foreach (Program connection in Connections)
                    text.Append("connection|").Append(connection._connectionVersion).Append("|")
                        .Append(Safe(connection._name)).Append("|").Append(connection._address.ToString("X")).Append("|")
                        .Append(connection._characteristic == null ? "0" : "1").Append("\n");
                for (int i = 0; i < Properties.Length; i++)
                    if (Properties[i] != null) text.Append("property|").Append(i).Append("|").Append(Properties[i]).Append("\n");
                for (int i = 0; i < Found.Count; i++)
                {
                    var hub = (Hub)Found[i];
                    text.Append("hub|").Append(i).Append("|").Append(Safe(hub.Name)).Append("|").Append(hub.Address.ToString("X")).Append("\n");
                }
                for (int index = 0; index < _attachedPortCount; index++)
                {
                    int port = AttachedPorts[index];
                    text.Append("port|").Append(port).Append("|").Append(Ports[port]).Append("|").Append(IsMotor(Ports[port]) ? "1" : "0").Append("|").Append(PortVersions[port]).Append("\n");
                    PortDetails details = Details[port];
                    if (details != null) AppendReading(text, port, details);
                }
                AppendMessages(text, _notificationSequence - _notificationCount);
                return text.ToString();
            }
        }
    }
}

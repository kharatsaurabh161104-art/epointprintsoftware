using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.IO;
using System.Linq;
using System.Management;
using System.Printing;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Storage;
using Windows.Storage.Streams;

namespace EPointPrintHelper
{
    internal static class Program
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer
        {
            MaxJsonLength = int.MaxValue
        };

        private static int Main(string[] args)
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;

            try
            {
                string rawInput = ReadInput(args);
                if (string.IsNullOrWhiteSpace(rawInput))
                {
                    WriteError("EMPTY_REQUEST", "No command JSON provided to ePointPrintHelper.");
                    return 1;
                }

                Dictionary<string, object> req = Json.Deserialize<Dictionary<string, object>>(rawInput);
                if (req == null)
                {
                    WriteError("INVALID_JSON", "Request payload could not be parsed as JSON.");
                    return 1;
                }

                string command = GetString(req, "command", "").Trim().ToLowerInvariant();
                switch (command)
                {
                    case "ping":
                        WriteOk(new Dictionary<string, object>
                        {
                            { "helper", "ePointPrintHelper" },
                            { "version", "1.0.0" },
                            { "runtime", Environment.Version.ToString() },
                            { "os", Environment.OSVersion.VersionString },
                            { "machine", Environment.MachineName },
                            { "timestamp", DateTime.UtcNow.ToString("o") }
                        });
                        return 0;

                    case "list-printers":
                        WriteOk(ListPrinters());
                        return 0;

                    case "printer-capabilities":
                        {
                            string printerName = GetString(req, "printerName", "");
                            if (string.IsNullOrWhiteSpace(printerName))
                            {
                                WriteError("MISSING_PRINTER", "printerName is required.");
                                return 1;
                            }
                            WriteOk(GetPrinterCapabilities(printerName));
                            return 0;
                        }

                    case "print-pdf":
                        WriteOk(PrintPdf(req));
                        return 0;

                    case "get-jobs":
                        {
                            List<string> printerNames = GetStringList(req, "printerNames");
                            WriteOk(GetSpoolerJobs(printerNames));
                            return 0;
                        }

                    case "cancel-job":
                        {
                            string printerName = GetString(req, "printerName", "");
                            int spoolerJobId = GetInt(req, "spoolerJobId", -1);
                            if (string.IsNullOrWhiteSpace(printerName) || spoolerJobId <= 0)
                            {
                                WriteError("INVALID_ARGS", "Valid printerName and spoolerJobId are required.");
                                return 1;
                            }
                            WriteOk(CancelSpoolerJob(printerName, spoolerJobId));
                            return 0;
                        }

                    default:
                        WriteError("UNKNOWN_COMMAND", "Unknown command: " + command);
                        return 1;
                }
            }
            catch (HelperException hx)
            {
                WriteError(hx.Code, hx.Message, hx.Details);
                return 2;
            }
            catch (Exception ex)
            {
                WriteError("INTERNAL_ERROR", ex.Message, new Dictionary<string, object>
                {
                    { "type", ex.GetType().FullName },
                    { "stack", ex.StackTrace ?? "" }
                });
                return 3;
            }
        }

        private static string ReadInput(string[] args)
        {
            if (args != null && args.Length >= 2 && args[0] == "--cmd-file")
            {
                return File.ReadAllText(args[1], Encoding.UTF8);
            }
            if (args != null && args.Length >= 1 && args[0] == "--ping")
            {
                return "{\"command\":\"ping\"}";
            }
            if (args != null && args.Length >= 1 && args[0] == "--list-printers")
            {
                return "{\"command\":\"list-printers\"}";
            }
            return Console.In.ReadToEnd();
        }

        private static void WriteOk(object data)
        {
            var resp = new Dictionary<string, object>
            {
                { "ok", true },
                { "data", data }
            };
            Console.Out.WriteLine(Json.Serialize(resp));
        }

        private static void WriteError(string code, string message, object details = null)
        {
            var resp = new Dictionary<string, object>
            {
                { "ok", false },
                { "error", new Dictionary<string, object>
                    {
                        { "code", code },
                        { "message", message },
                        { "details", details }
                    }
                }
            };
            Console.Out.WriteLine(Json.Serialize(resp));
        }

        // -------------------- WMI Enrichment --------------------

        private sealed class WmiPrinterInfo
        {
            public string Name;
            public bool WorkOffline;
            public bool IsDefault;
            public bool Shared;
            public string PortName;
            public string DriverName;
            public string Comment;
            public string Location;
            public int PrinterStatus;
            public int ExtendedPrinterStatus;
            public int DetectedErrorState;
            public bool Local;
            public bool Network;
        }

        private static Dictionary<string, WmiPrinterInfo> QueryWmiPrinters()
        {
            var map = new Dictionary<string, WmiPrinterInfo>(StringComparer.OrdinalIgnoreCase);
            try
            {
                using (var searcher = new ManagementObjectSearcher(
                    "SELECT Name, WorkOffline, Default, Shared, PortName, DriverName, Comment, Location, PrinterStatus, ExtendedPrinterStatus, DetectedErrorState, Local, Network FROM Win32_Printer"))
                {
                    foreach (ManagementObject obj in searcher.Get())
                    {
                        using (obj)
                        {
                            string name = Convert.ToString(obj["Name"]) ?? "";
                            if (string.IsNullOrEmpty(name)) continue;
                            map[name] = new WmiPrinterInfo
                            {
                                Name = name,
                                WorkOffline = obj["WorkOffline"] != null && Convert.ToBoolean(obj["WorkOffline"]),
                                IsDefault = obj["Default"] != null && Convert.ToBoolean(obj["Default"]),
                                Shared = obj["Shared"] != null && Convert.ToBoolean(obj["Shared"]),
                                PortName = Convert.ToString(obj["PortName"]) ?? "",
                                DriverName = Convert.ToString(obj["DriverName"]) ?? "",
                                Comment = Convert.ToString(obj["Comment"]) ?? "",
                                Location = Convert.ToString(obj["Location"]) ?? "",
                                PrinterStatus = obj["PrinterStatus"] != null ? Convert.ToInt32(obj["PrinterStatus"]) : 0,
                                ExtendedPrinterStatus = obj["ExtendedPrinterStatus"] != null ? Convert.ToInt32(obj["ExtendedPrinterStatus"]) : 0,
                                DetectedErrorState = obj["DetectedErrorState"] != null ? Convert.ToInt32(obj["DetectedErrorState"]) : 0,
                                Local = obj["Local"] != null && Convert.ToBoolean(obj["Local"]),
                                Network = obj["Network"] != null && Convert.ToBoolean(obj["Network"])
                            };
                        }
                    }
                }
            }
            catch
            {
                // Gracefully degrade to LocalPrintServer if WMI is blocked/unavailable.
            }
            return map;
        }

        private static string GetDefaultPrinterName()
        {
            try
            {
                var ps = new PrinterSettings();
                if (!string.IsNullOrEmpty(ps.PrinterName))
                {
                    return ps.PrinterName;
                }
            }
            catch { }

            try
            {
                using (var server = new LocalPrintServer())
                using (var dq = server.DefaultPrintQueue)
                {
                    if (dq != null) return dq.FullName;
                }
            }
            catch { }
            return "";
        }

        private static string ClassifyConnectionType(string name, string port, string driver, bool isShared, bool isNetwork)
        {
            string p = (port ?? "").Trim().ToUpperInvariant();
            string d = (driver ?? "").Trim().ToUpperInvariant();
            string n = (name ?? "").Trim().ToUpperInvariant();

            if (p == "PORTPROMPT:" || p == "NUL:" || p == "FILE:" || p.StartsWith("XPSPORT") ||
                p.StartsWith("SHRFAX") || d.Contains("PRINT TO PDF") || d.Contains("ONENOTE") ||
                d.Contains("XPS DOCUMENT WRITER") || n.Contains("MICROSOFT PRINT TO PDF") ||
                n.Contains("ONENOTE"))
            {
                return "Virtual";
            }
            if (p.StartsWith("USB"))
            {
                return "USB";
            }
            if (p.StartsWith("WSD") || p.StartsWith("IPP") || p.Contains("WIFI") || p.Contains("WIRELESS") || n.Contains("WI-FI"))
            {
                return "Wi-Fi / WSD";
            }
            if (isNetwork || n.StartsWith("\\\\") || p.StartsWith("IP_") || p.StartsWith("TCP") ||
                Regex.IsMatch(p, @"^\d{1,3}(\.\d{1,3}){3}(:\d+)?$") || isShared)
            {
                return "LAN / Network";
            }
            return "Other";
        }

        private static string BuildStatusText(PrintQueue q, WmiPrinterInfo wmi, string connectionType, out bool isOffline, out bool isInError, out bool isPaused)
        {
            isOffline = false;
            isInError = false;
            isPaused = false;

            if (wmi != null && wmi.WorkOffline)
            {
                isOffline = true;
            }

            try
            {
                q.Refresh();
                var st = q.QueueStatus;
                if ((st & PrintQueueStatus.Offline) != 0 || (st & PrintQueueStatus.NotAvailable) != 0 || (st & PrintQueueStatus.ServerUnknown) != 0)
                    isOffline = true;
                if ((st & PrintQueueStatus.Error) != 0 || (st & PrintQueueStatus.PaperJam) != 0 ||
                    (st & PrintQueueStatus.PaperOut) != 0 || (st & PrintQueueStatus.DoorOpen) != 0 ||
                    (st & PrintQueueStatus.OutOfMemory) != 0 || (st & PrintQueueStatus.UserIntervention) != 0 ||
                    (st & PrintQueueStatus.OutputBinFull) != 0)
                    isInError = true;
                if ((st & PrintQueueStatus.Paused) != 0)
                    isPaused = true;

                if (connectionType == "Virtual" && !isOffline && !isInError && !isPaused)
                    return "Virtual Ready";

                var flags = new List<string>();
                if (isOffline) flags.Add("Offline");
                if ((st & PrintQueueStatus.PaperJam) != 0) flags.Add("Paper Jam");
                if ((st & PrintQueueStatus.PaperOut) != 0) flags.Add("Paper Out");
                if ((st & PrintQueueStatus.DoorOpen) != 0) flags.Add("Door Open");
                if ((st & PrintQueueStatus.TonerLow) != 0) flags.Add("Toner Low");
                if ((st & PrintQueueStatus.OutputBinFull) != 0) flags.Add("Output Bin Full");
                if ((st & PrintQueueStatus.UserIntervention) != 0) flags.Add("Attention Needed");
                if ((st & PrintQueueStatus.Error) != 0) flags.Add("Error");
                if (isPaused) flags.Add("Paused");
                if ((st & PrintQueueStatus.Printing) != 0) flags.Add("Printing");
                if ((st & PrintQueueStatus.WarmingUp) != 0) flags.Add("Warming Up");
                if ((st & PrintQueueStatus.Busy) != 0) flags.Add("Busy");
                if ((st & PrintQueueStatus.Waiting) != 0) flags.Add("Waiting");

                if (flags.Count > 0)
                    return string.Join(", ", flags);

                if (wmi != null)
                {
                    if (wmi.DetectedErrorState == 4) { isInError = true; return "Paper Out"; }
                    if (wmi.DetectedErrorState == 5) { return "Toner Low"; }
                    if (wmi.DetectedErrorState == 8) { isInError = true; return "Paper Jam"; }
                    if (wmi.DetectedErrorState == 9) { isOffline = true; return "Offline"; }
                    if (wmi.DetectedErrorState == 10) { isInError = true; return "Service Requested"; }
                }

                return "Ready";
            }
            catch
            {
                if (isOffline) return "Offline";
                return "Unknown";
            }
        }

        private static Dictionary<string, object> InspectCapabilities(PrintQueue queue, string printerName)
        {
            bool supportsDuplex = false;
            bool supportsLongEdge = false;
            bool supportsShortEdge = false;
            bool supportsColor = false;
            int maxCopies = 999;
            string duplexSource = "none";
            int maxDpi = 0;
            int defaultDpi = 0;
            var paperSizes = new List<Dictionary<string, object>>();
            var seenSizes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var resolutions = new List<Dictionary<string, object>>();
            var seenResolutions = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var qualitativeResolutions = new List<string>();
            var seenQualitative = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var outputQualities = new List<string>();
            var seenOutputQualities = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            try
            {
                var caps = queue.GetPrintCapabilities();
                if (caps != null)
                {
                    if (caps.DuplexingCapability != null)
                    {
                        if (caps.DuplexingCapability.Contains(Duplexing.TwoSidedLongEdge))
                        {
                            supportsLongEdge = true;
                            supportsDuplex = true;
                        }
                        if (caps.DuplexingCapability.Contains(Duplexing.TwoSidedShortEdge))
                        {
                            supportsShortEdge = true;
                            supportsDuplex = true;
                        }
                        if (supportsDuplex) duplexSource = "PrintCapabilities";
                    }

                    if (caps.OutputColorCapability != null)
                    {
                        supportsColor = caps.OutputColorCapability.Contains(OutputColor.Color);
                    }

                    if (caps.MaxCopyCount.HasValue && caps.MaxCopyCount.Value > 0)
                    {
                        maxCopies = caps.MaxCopyCount.Value;
                    }

                    if (caps.OutputQualityCapability != null)
                    {
                        foreach (var oq in caps.OutputQualityCapability)
                        {
                            string qName = oq.ToString();
                            if (!string.IsNullOrWhiteSpace(qName) && seenOutputQualities.Add(qName))
                            {
                                outputQualities.Add(qName);
                            }
                        }
                    }

                    if (caps.PageResolutionCapability != null)
                    {
                        foreach (var pr in caps.PageResolutionCapability)
                        {
                            int rx = pr.X.HasValue ? pr.X.Value : 0;
                            int ry = pr.Y.HasValue ? pr.Y.Value : 0;
                            string qual = pr.QualitativeResolution.HasValue ? pr.QualitativeResolution.Value.ToString() : "Custom";
                            if (rx > 0 && ry > 0)
                            {
                                int highAxis = Math.Max(rx, ry);
                                if (highAxis > maxDpi) maxDpi = highAxis;
                                string key = rx + "x" + ry;
                                if (seenResolutions.Add(key))
                                {
                                    resolutions.Add(new Dictionary<string, object>
                                    {
                                        { "xDpi", rx },
                                        { "yDpi", ry },
                                        { "kind", qual },
                                        { "label", rx == ry ? (rx + " DPI") : (rx + "×" + ry + " DPI") }
                                    });
                                }
                            }
                            else if (!string.IsNullOrWhiteSpace(qual) && qual != "Custom" && seenQualitative.Add(qual))
                            {
                                qualitativeResolutions.Add(qual);
                            }
                        }
                    }

                    if (caps.PageMediaSizeCapability != null)
                    {
                        foreach (var media in caps.PageMediaSizeCapability)
                        {
                            string rawName = media.PageMediaSizeName.HasValue
                                ? media.PageMediaSizeName.Value.ToString()
                                : "Custom";
                            double widthMm = media.Width.HasValue ? Math.Round(media.Width.Value * 25.4 / 96.0, 1) : 0;
                            double heightMm = media.Height.HasValue ? Math.Round(media.Height.Value * 25.4 / 96.0, 1) : 0;
                            if (widthMm <= 0 || heightMm <= 0) continue;

                            string label = FriendlyPaperName(rawName, widthMm, heightMm);
                            string key = label + "|" + Math.Round(widthMm) + "x" + Math.Round(heightMm);
                            if (seenSizes.Add(key))
                            {
                                paperSizes.Add(new Dictionary<string, object>
                                {
                                    { "id", rawName },
                                    { "name", label },
                                    { "widthMm", widthMm },
                                    { "heightMm", heightMm }
                                });
                            }
                        }
                    }
                }
            }
            catch { }

            try
            {
                var ps = new PrinterSettings { PrinterName = printerName };
                if (ps.IsValid)
                {
                    if (ps.CanDuplex)
                    {
                        if (!supportsDuplex)
                        {
                            supportsDuplex = true;
                            supportsLongEdge = true;
                            supportsShortEdge = true;
                            duplexSource = "PrinterSettings.CanDuplex";
                        }
                        else
                        {
                            duplexSource += "+CanDuplex";
                        }
                    }
                    if (ps.SupportsColor) supportsColor = true;
                    if (ps.MaximumCopies > 0 && ps.MaximumCopies < 10000) maxCopies = ps.MaximumCopies;

                    try
                    {
                        var defRes = ps.DefaultPageSettings.PrinterResolution;
                        if (defRes != null && defRes.X > 0 && defRes.Y > 0)
                        {
                            defaultDpi = Math.Max(defRes.X, defRes.Y);
                        }
                    }
                    catch { }

                    try
                    {
                        foreach (PrinterResolution pr in ps.PrinterResolutions)
                        {
                            if (pr.X > 0 && pr.Y > 0)
                            {
                                int highAxis = Math.Max(pr.X, pr.Y);
                                if (highAxis > maxDpi) maxDpi = highAxis;
                                string key = pr.X + "x" + pr.Y;
                                if (seenResolutions.Add(key))
                                {
                                    resolutions.Add(new Dictionary<string, object>
                                    {
                                        { "xDpi", pr.X },
                                        { "yDpi", pr.Y },
                                        { "kind", pr.Kind.ToString() },
                                        { "label", pr.X == pr.Y ? (pr.X + " DPI") : (pr.X + "×" + pr.Y + " DPI") }
                                    });
                                }
                            }
                            else
                            {
                                string q = pr.Kind.ToString();
                                if (!string.IsNullOrWhiteSpace(q) && q != "Custom" && seenQualitative.Add(q))
                                {
                                    qualitativeResolutions.Add(q);
                                }
                            }
                        }
                    }
                    catch { }

                    foreach (PaperSize p in ps.PaperSizes)
                    {
                        double wMm = Math.Round(p.Width * 25.4 / 100.0, 1);
                        double hMm = Math.Round(p.Height * 25.4 / 100.0, 1);
                        if (wMm <= 0 || hMm <= 0) continue;
                        string label = string.IsNullOrWhiteSpace(p.PaperName) ? FriendlyPaperName(p.Kind.ToString(), wMm, hMm) : p.PaperName.Trim();
                        string key = label + "|" + Math.Round(wMm) + "x" + Math.Round(hMm);
                        if (seenSizes.Add(key))
                        {
                            paperSizes.Add(new Dictionary<string, object>
                            {
                                { "id", p.Kind.ToString() },
                                { "name", label },
                                { "widthMm", wMm },
                                { "heightMm", hMm }
                            });
                        }
                    }
                }
            }
            catch { }

            resolutions = resolutions
                .OrderByDescending(r => Math.Max(Convert.ToInt32(r["xDpi"]), Convert.ToInt32(r["yDpi"])))
                .ToList();

            return new Dictionary<string, object>
            {
                { "supportsDuplex", supportsDuplex },
                { "supportsLongEdge", supportsLongEdge },
                { "supportsShortEdge", supportsShortEdge },
                { "duplexSource", duplexSource },
                { "supportsColor", supportsColor },
                { "maxCopies", maxCopies },
                { "maxDpi", maxDpi },
                { "defaultDpi", defaultDpi },
                { "resolutions", resolutions },
                { "qualitativeResolutions", qualitativeResolutions },
                { "outputQualities", outputQualities },
                { "paperSizes", paperSizes }
            };
        }

        private static string FriendlyPaperName(string raw, double wMm, double hMm)
        {
            if (Math.Abs(wMm - 210) <= 2 && Math.Abs(hMm - 297) <= 2) return "A4";
            if (Math.Abs(wMm - 148) <= 2 && Math.Abs(hMm - 210) <= 2) return "A5";
            if (Math.Abs(wMm - 297) <= 2 && Math.Abs(hMm - 420) <= 2) return "A3";
            if (Math.Abs(wMm - 102) <= 3 && Math.Abs(hMm - 152) <= 3) return "4×6 in";
            if (Math.Abs(wMm - 100) <= 3 && Math.Abs(hMm - 148) <= 3) return "4×6 in (Postcard)";
            if (Math.Abs(wMm - 127) <= 3 && Math.Abs(hMm - 178) <= 3) return "5×7 in";
            if (Math.Abs(wMm - 215.9) <= 2 && Math.Abs(hMm - 279.4) <= 2) return "Letter";
            if (Math.Abs(wMm - 215.9) <= 2 && Math.Abs(hMm - 355.6) <= 2) return "Legal";
            return Regex.Replace(raw.Replace("ISO", "").Replace("NorthAmerica", "").Replace("Japan", ""), "([a-z])([A-Z])", "$1 $2").Trim();
        }

        private static object ListPrinters()
        {
            var wmiMap = QueryWmiPrinters();
            string defaultName = GetDefaultPrinterName();
            var list = new List<Dictionary<string, object>>();

            using (var server = new LocalPrintServer())
            {
                var flags = new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections };
                var queues = server.GetPrintQueues(flags);

                foreach (var q in queues)
                {
                    using (q)
                    {
                        string name = q.FullName;
                        WmiPrinterInfo wmi;
                        wmiMap.TryGetValue(name, out wmi);

                        string port = "";
                        try { port = q.QueuePort != null ? (q.QueuePort.Name ?? "") : (wmi != null ? wmi.PortName : ""); } catch { port = wmi != null ? wmi.PortName : ""; }
                        string driver = "";
                        try { driver = q.QueueDriver != null ? (q.QueueDriver.Name ?? "") : (wmi != null ? wmi.DriverName : ""); } catch { driver = wmi != null ? wmi.DriverName : ""; }
                        bool isShared = q.IsShared || (wmi != null && wmi.Shared);
                        bool isNetwork = (wmi != null && wmi.Network) || name.StartsWith("\\\\");
                        bool isDefault = string.Equals(name, defaultName, StringComparison.OrdinalIgnoreCase) || (wmi != null && wmi.IsDefault);

                        string connType = ClassifyConnectionType(name, port, driver, isShared, isNetwork);
                        bool isOffline, isInError, isPaused;
                        string statusText = BuildStatusText(q, wmi, connType, out isOffline, out isInError, out isPaused);
                        int jobCount = 0;
                        try { jobCount = q.NumberOfJobs; } catch { }

                        var caps = InspectCapabilities(q, name);

                        list.Add(new Dictionary<string, object>
                        {
                            { "name", name },
                            { "driverName", driver },
                            { "portName", port },
                            { "connectionType", connType },
                            { "isDefault", isDefault },
                            { "isShared", isShared },
                            { "isVirtual", connType == "Virtual" },
                            { "isOffline", isOffline },
                            { "isInError", isInError },
                            { "isPaused", isPaused },
                            { "statusText", statusText },
                            { "jobCount", jobCount },
                            { "location", wmi != null ? wmi.Location : (q.Location ?? "") },
                            { "comment", wmi != null ? wmi.Comment : (q.Comment ?? "") },
                            { "supportsDuplex", caps["supportsDuplex"] },
                            { "supportsLongEdge", caps["supportsLongEdge"] },
                            { "supportsShortEdge", caps["supportsShortEdge"] },
                            { "supportsColor", caps["supportsColor"] },
                            { "maxCopies", caps["maxCopies"] },
                            { "maxDpi", caps["maxDpi"] },
                            { "defaultDpi", caps["defaultDpi"] },
                            { "resolutions", caps["resolutions"] },
                            { "qualitativeResolutions", caps["qualitativeResolutions"] },
                            { "outputQualities", caps["outputQualities"] },
                            { "duplexSource", caps["duplexSource"] },
                            { "paperSizes", caps["paperSizes"] }
                        });
                    }
                }
            }

            // Sort default first, then Ready physical printers, then Virtual, then Offline
            var sorted = list
                .OrderByDescending(p => Convert.ToBoolean(p["isDefault"]))
                .ThenBy(p => Convert.ToBoolean(p["isOffline"]) ? 1 : 0)
                .ThenBy(p => Convert.ToBoolean(p["isVirtual"]) ? 1 : 0)
                .ThenBy(p => Convert.ToString(p["name"]), StringComparer.OrdinalIgnoreCase)
                .ToList();

            return new Dictionary<string, object>
            {
                { "printers", sorted },
                { "defaultPrinter", defaultName }
            };
        }

        private static PrintQueue OpenPrintQueue(LocalPrintServer server, string printerName)
        {
            var flags = new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections };
            foreach (var q in server.GetPrintQueues(flags))
            {
                if (string.Equals(q.FullName, printerName, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(q.Name, printerName, StringComparison.OrdinalIgnoreCase))
                {
                    return q;
                }
                q.Dispose();
            }
            return null;
        }

        private static object GetPrinterCapabilities(string printerName)
        {
            var wmiMap = QueryWmiPrinters();
            using (var server = new LocalPrintServer())
            using (var q = OpenPrintQueue(server, printerName))
            {
                if (q == null)
                    throw new HelperException("PRINTER_NOT_FOUND", "Printer not found: " + printerName);

                WmiPrinterInfo wmi;
                wmiMap.TryGetValue(q.FullName, out wmi);
                string port = "";
                try { port = q.QueuePort != null ? (q.QueuePort.Name ?? "") : ""; } catch { }
                string driver = "";
                try { driver = q.QueueDriver != null ? (q.QueueDriver.Name ?? "") : ""; } catch { }
                string connType = ClassifyConnectionType(q.FullName, port, driver, q.IsShared, (wmi != null && wmi.Network) || q.FullName.StartsWith("\\\\"));
                bool isOffline, isInError, isPaused;
                string statusText = BuildStatusText(q, wmi, connType, out isOffline, out isInError, out isPaused);
                var caps = InspectCapabilities(q, q.FullName);

                caps["printerName"] = q.FullName;
                caps["driverName"] = driver;
                caps["portName"] = port;
                caps["connectionType"] = connType;
                caps["statusText"] = statusText;
                caps["isOffline"] = isOffline;
                caps["isInError"] = isInError;
                caps["isPaused"] = isPaused;
                caps["jobCount"] = q.NumberOfJobs;
                return caps;
            }
        }

        // -------------------- WinRT Async Helper --------------------

        private static T AwaitOp<T>(IAsyncOperation<T> op)
        {
            using (var done = new ManualResetEventSlim(false))
            {
                Exception error = null;
                T result = default(T);
                op.Completed = (info, status) =>
                {
                    try
                    {
                        if (status == AsyncStatus.Completed)
                        {
                            result = info.GetResults();
                        }
                        else if (status == AsyncStatus.Error)
                        {
                            error = info.ErrorCode ?? new Exception("WinRT async operation failed.");
                        }
                        else
                        {
                            error = new OperationCanceledException("WinRT async operation was cancelled.");
                        }
                    }
                    catch (Exception ex)
                    {
                        error = ex;
                    }
                    finally
                    {
                        done.Set();
                    }
                };
                done.Wait();
                if (error != null) throw error;
                return result;
            }
        }

        private static void AwaitAction(IAsyncAction action)
        {
            using (var done = new ManualResetEventSlim(false))
            {
                Exception error = null;
                action.Completed = (info, status) =>
                {
                    try
                    {
                        if (status == AsyncStatus.Error)
                            error = info.ErrorCode ?? new Exception("WinRT async action failed.");
                        else if (status == AsyncStatus.Canceled)
                            error = new OperationCanceledException("WinRT async action was cancelled.");
                    }
                    catch (Exception ex)
                    {
                        error = ex;
                    }
                    finally
                    {
                        done.Set();
                    }
                };
                done.Wait();
                if (error != null) throw error;
            }
        }

        // -------------------- PDF Printing --------------------

        private static List<int> ParsePageSelection(string pageRange, int totalPages)
        {
            if (string.IsNullOrWhiteSpace(pageRange) ||
                pageRange.Trim().Equals("all", StringComparison.OrdinalIgnoreCase))
            {
                return Enumerable.Range(1, totalPages).ToList();
            }

            var selected = new SortedSet<int>();
            string[] tokens = pageRange.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries);
            if (tokens.Length == 0)
                throw new HelperException("INVALID_PAGE_RANGE", "Page range is empty.");

            foreach (string rawToken in tokens)
            {
                string tok = rawToken.Trim();
                if (Regex.IsMatch(tok, @"^\d+$"))
                {
                    int p = int.Parse(tok);
                    if (p < 1 || p > totalPages)
                        throw new HelperException("INVALID_PAGE_RANGE", string.Format("Page {0} is outside document range 1-{1}.", p, totalPages));
                    selected.Add(p);
                }
                else
                {
                    var m = Regex.Match(tok, @"^(\d+)\s*-\s*(\d+)$");
                    if (!m.Success)
                        throw new HelperException("INVALID_PAGE_RANGE", "Invalid page range token: " + tok);
                    int start = int.Parse(m.Groups[1].Value);
                    int end = int.Parse(m.Groups[2].Value);
                    if (start > end || start < 1 || end > totalPages)
                        throw new HelperException("INVALID_PAGE_RANGE", string.Format("Range {0}-{1} is outside document range 1-{2}.", start, end, totalPages));
                    for (int p = start; p <= end; p++) selected.Add(p);
                }
            }

            if (selected.Count == 0)
                throw new HelperException("INVALID_PAGE_RANGE", "No pages selected.");
            return selected.ToList();
        }

        private static PaperSize MatchPaperSize(PrinterSettings ps, string paperSizeName, double? widthMm, double? heightMm)
        {
            if (string.IsNullOrWhiteSpace(paperSizeName) && (!widthMm.HasValue || !heightMm.HasValue))
                return null;

            string target = (paperSizeName ?? "").Trim().ToLowerInvariant();

            // 1. Exact mm match when explicit dimensions are given
            if (widthMm.HasValue && heightMm.HasValue && widthMm.Value > 0 && heightMm.Value > 0)
            {
                double tW = widthMm.Value / 25.4 * 100.0;
                double tH = heightMm.Value / 25.4 * 100.0;
                foreach (PaperSize p in ps.PaperSizes)
                {
                    bool direct = Math.Abs(p.Width - tW) <= 12 && Math.Abs(p.Height - tH) <= 12;
                    bool swapped = Math.Abs(p.Width - tH) <= 12 && Math.Abs(p.Height - tW) <= 12;
                    if (direct || swapped) return p;
                }
            }

            // 2. Name / alias match
            var aliases = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase)
            {
                { "a4", new[] { "a4" } },
                { "a5", new[] { "a5" } },
                { "a3", new[] { "a3" } },
                { "letter", new[] { "letter" } },
                { "legal", new[] { "legal" } },
                { "4x6", new[] { "4x6", "4×6", "4 x 6", "10x15", "10 x 15", "100x148", "postcard", "hagaki", "kg" } },
                { "5x7", new[] { "5x7", "5×7", "5 x 7", "13x18", "2l" } }
            };

            List<string> searchTerms = new List<string> { target };
            foreach (var kv in aliases)
            {
                if (target.Contains(kv.Key) || kv.Value.Any(v => target.Contains(v)))
                {
                    searchTerms.AddRange(kv.Value);
                }
            }

            foreach (PaperSize p in ps.PaperSizes)
            {
                string pn = (p.PaperName ?? "").ToLowerInvariant();
                if (pn == target) return p;
            }
            foreach (string term in searchTerms)
            {
                foreach (PaperSize p in ps.PaperSizes)
                {
                    string pn = (p.PaperName ?? "").ToLowerInvariant();
                    if (pn.Contains(term)) return p;
                }
            }

            if (widthMm.HasValue && heightMm.HasValue && widthMm.Value > 0 && heightMm.Value > 0)
            {
                int w = (int)Math.Round(widthMm.Value / 25.4 * 100.0);
                int h = (int)Math.Round(heightMm.Value / 25.4 * 100.0);
                return new PaperSize(string.IsNullOrWhiteSpace(paperSizeName) ? "Custom" : paperSizeName, w, h);
            }
            return null;
        }

        private static HashSet<int> SnapshotJobIds(PrintQueue queue)
        {
            var ids = new HashSet<int>();
            try
            {
                queue.Refresh();
                foreach (var j in queue.GetPrintJobInfoCollection())
                {
                    using (j)
                    {
                        ids.Add(j.JobIdentifier);
                    }
                }
            }
            catch { }
            return ids;
        }

        private static object PrintPdf(Dictionary<string, object> req)
        {
            string filePath = GetString(req, "filePath", "");
            string printerName = GetString(req, "printerName", "");
            string jobTitle = GetString(req, "jobTitle", "");
            int copies = GetInt(req, "copies", 1);
            string printSides = GetString(req, "printSides", "single").Trim().ToLowerInvariant(); // single | duplex
            string duplexBinding = GetString(req, "duplexBinding", "long_edge").Trim().ToLowerInvariant(); // long_edge | short_edge
            string pageRange = GetString(req, "pageRange", "all");
            string paperSizeName = GetString(req, "paperSize", "");
            double? paperWidthMm = GetNullableDouble(req, "paperWidthMm");
            double? paperHeightMm = GetNullableDouble(req, "paperHeightMm");
            string orientation = GetString(req, "orientation", "auto").Trim().ToLowerInvariant(); // auto | portrait | landscape
            string fitMode = GetString(req, "fitMode", "contain").Trim().ToLowerInvariant(); // contain | cover | actual
            string printQuality = GetString(req, "printQuality", "maximum").Trim().ToLowerInvariant(); // maximum | high | standard
            if (printQuality != "maximum" && printQuality != "high" && printQuality != "standard")
                printQuality = "maximum";
            string colorMode = GetString(req, "colorMode", "auto").Trim().ToLowerInvariant(); // auto | color | grayscale
            int requestedDpi = GetInt(req, "dpi", 0); // 0 = auto from printQuality & real printer driver capability
            bool allowFallbackToSimplex = GetBool(req, "allowFallbackToSimplex", false);
            bool allowOfflineQueue = GetBool(req, "allowOfflineQueue", false);
            string outputFilePath = GetString(req, "outputFilePath", ""); // optional for virtual PrintToFile verification

            if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath))
                throw new HelperException("FILE_NOT_FOUND", "PDF file does not exist: " + filePath);
            if (string.IsNullOrWhiteSpace(printerName))
                throw new HelperException("MISSING_PRINTER", "No printer selected.");
            if (copies < 1 || copies > 999)
                throw new HelperException("INVALID_COPIES", "Copies must be between 1 and 999.");

            bool wantsDuplex = printSides == "duplex" || printSides == "both" || printSides == "two_sided";
            var warnings = new List<string>();
            var wmiMap = QueryWmiPrinters();

            using (var server = new LocalPrintServer())
            using (var queue = OpenPrintQueue(server, printerName))
            {
                if (queue == null)
                    throw new HelperException("PRINTER_NOT_FOUND", "Installed Windows printer not found: " + printerName);

                WmiPrinterInfo wmi;
                wmiMap.TryGetValue(queue.FullName, out wmi);
                string port = "";
                try { port = queue.QueuePort != null ? (queue.QueuePort.Name ?? "") : ""; } catch { }
                string driver = "";
                try { driver = queue.QueueDriver != null ? (queue.QueueDriver.Name ?? "") : ""; } catch { }
                string connType = ClassifyConnectionType(queue.FullName, port, driver, queue.IsShared, (wmi != null && wmi.Network) || queue.FullName.StartsWith("\\\\"));

                bool isOffline, isInError, isPaused;
                string statusText = BuildStatusText(queue, wmi, connType, out isOffline, out isInError, out isPaused);

                if (isOffline && !allowOfflineQueue)
                {
                    throw new HelperException("PRINTER_OFFLINE",
                        string.Format("Printer \"{0}\" is currently Offline or disconnected ({1}).", queue.FullName, statusText),
                        new Dictionary<string, object> { { "statusText", statusText }, { "portName", port } });
                }
                if (isInError && !allowOfflineQueue)
                {
                    throw new HelperException("PRINTER_ERROR",
                        string.Format("Printer \"{0}\" reports an error state ({1}).", queue.FullName, statusText),
                        new Dictionary<string, object> { { "statusText", statusText } });
                }
                if (isOffline && allowOfflineQueue)
                {
                    warnings.Add("Printer appears offline; job queued in Windows spooler per offline setting.");
                }
                if (isPaused)
                {
                    warnings.Add("Printer queue is paused; job will wait in Windows spooler until resumed.");
                }

                var caps = InspectCapabilities(queue, queue.FullName);
                bool supportsDuplex = Convert.ToBoolean(caps["supportsDuplex"]);
                bool supportsLongEdge = Convert.ToBoolean(caps["supportsLongEdge"]);
                bool supportsShortEdge = Convert.ToBoolean(caps["supportsShortEdge"]);
                bool supportsColor = Convert.ToBoolean(caps["supportsColor"]);
                int maxCopies = Convert.ToInt32(caps["maxCopies"]);
                int maxDriverDpi = Convert.ToInt32(caps["maxDpi"]);
                var outputQualityCaps = caps["outputQualities"] as List<string> ?? new List<string>();

                // Resolve real target DPI from selected global printQuality & printer driver capability (no 300/600 DPI ceiling!)
                int targetDpi;
                if (requestedDpi > 0)
                {
                    int clamped = Math.Max(72, Math.Min(4800, requestedDpi));
                    if (maxDriverDpi > 0 && clamped > maxDriverDpi)
                    {
                        warnings.Add(string.Format("Printer \"{0}\" reports max {1} DPI; using driver maximum {1} DPI instead of {2} DPI.", queue.FullName, maxDriverDpi, clamped));
                        targetDpi = maxDriverDpi;
                    }
                    else
                    {
                        targetDpi = clamped;
                    }
                }
                else if (printQuality == "standard")
                {
                    targetDpi = maxDriverDpi > 0 ? Math.Min(maxDriverDpi, 300) : 300;
                }
                else if (printQuality == "high")
                {
                    targetDpi = maxDriverDpi > 0 ? Math.Min(maxDriverDpi, 600) : 600;
                }
                else
                {
                    // Maximum Quality: use highest actual numeric resolution advertised by driver (e.g. 600, 1200, 2400 DPI...)
                    if (maxDriverDpi > 0)
                    {
                        targetDpi = maxDriverDpi;
                    }
                    else
                    {
                        targetDpi = 600;
                        warnings.Add(string.Format("Printer \"{0}\" did not advertise a numeric DPI resolution; rendering at 600 DPI with driver High quality.", queue.FullName));
                    }
                }

                string selectedOutputQuality = "Driver Default";
                string selectedPrinterResLabel = targetDpi + " DPI";
                int minEffectiveDpiUsed = targetDpi;
                int totalBandsRendered = 0;

                Duplex selectedDuplex = Duplex.Simplex;
                string effectiveSides = "single";
                string effectiveBinding = "none";

                if (wantsDuplex)
                {
                    bool requestedShort = duplexBinding == "short_edge" || duplexBinding == "short" || duplexBinding == "horizontal";
                    bool bindingSupported = requestedShort ? supportsShortEdge : supportsLongEdge;

                    if (!supportsDuplex)
                    {
                        string msg = string.Format("Printer \"{0}\" does not support duplex (two-sided) printing.", queue.FullName);
                        if (!allowFallbackToSimplex)
                        {
                            throw new HelperException("DUPLEX_UNSUPPORTED", msg,
                                new Dictionary<string, object> { { "printerName", queue.FullName }, { "supportsDuplex", false } });
                        }
                        warnings.Add(msg + " Falling back to single-sided per user confirmation.");
                    }
                    else
                    {
                        if (!bindingSupported)
                        {
                            warnings.Add(string.Format("Requested binding \"{0}\" was not explicitly listed by driver; applying driver duplex mode.", duplexBinding));
                        }
                        selectedDuplex = requestedShort ? Duplex.Horizontal : Duplex.Vertical;
                        effectiveSides = "duplex";
                        effectiveBinding = requestedShort ? "short_edge" : "long_edge";
                    }
                }

                // Load PDF natively using Windows.Data.Pdf (zero external viewer!)
                StorageFile storageFile = AwaitOp(StorageFile.GetFileFromPathAsync(Path.GetFullPath(filePath)));
                PdfDocument pdfDoc = AwaitOp(PdfDocument.LoadFromFileAsync(storageFile));
                int totalPdfPages = (int)pdfDoc.PageCount;
                if (totalPdfPages <= 0)
                    throw new HelperException("EMPTY_PDF", "PDF document contains no printable pages.");

                List<int> pageNumbers = ParsePageSelection(pageRange, totalPdfPages);

                // Determine document-level orientation for Auto mode (stable for duplex!)
                bool firstPageLandscape = false;
                using (PdfPage firstPage = pdfDoc.GetPage((uint)(pageNumbers[0] - 1)))
                {
                    firstPageLandscape = firstPage.Size.Width > firstPage.Size.Height;
                }

                bool docLandscape = orientation == "landscape"
                    ? true
                    : (orientation == "portrait" ? false : firstPageLandscape);

                string safeDocTitle = string.IsNullOrWhiteSpace(jobTitle)
                    ? ("ePoint - " + Path.GetFileName(filePath))
                    : jobTitle;
                if (safeDocTitle.Length > 120) safeDocTitle = safeDocTitle.Substring(0, 120);

                // Driver copies handling (if copies > maxCopies, run collated loops? Report clearly!)
                int copiesPerSubmit = Math.Min(copies, Math.Max(1, maxCopies));
                int submitLoops = (copies > copiesPerSubmit) ? (int)Math.Ceiling((double)copies / copiesPerSubmit) : 1;
                if (submitLoops > 1)
                {
                    warnings.Add(string.Format("Printer driver reports max {0} copies per job; submitting {1} collated passes to reach {2} copies.", maxCopies, submitLoops, copies));
                }

                // Choose preferred non-draft PrintTicket OutputQuality & Resolution (local reference only; do not alter global OS defaults)
                try
                {
                    var ticket = queue.DefaultPrintTicket;
                    if (ticket != null)
                    {
                        if (effectiveSides == "duplex")
                        {
                            ticket.Duplexing = (effectiveBinding == "short_edge")
                                ? Duplexing.TwoSidedShortEdge
                                : Duplexing.TwoSidedLongEdge;
                        }
                        else
                        {
                            ticket.Duplexing = Duplexing.OneSided;
                        }

                        if (outputQualityCaps.Count > 0)
                        {
                            if (printQuality == "maximum" && outputQualityCaps.Contains("Photographic"))
                            {
                                ticket.OutputQuality = OutputQuality.Photographic;
                                selectedOutputQuality = "Photographic";
                            }
                            else if ((printQuality == "maximum" || printQuality == "high") && outputQualityCaps.Contains("High"))
                            {
                                ticket.OutputQuality = OutputQuality.High;
                                selectedOutputQuality = "High";
                            }
                            else if (outputQualityCaps.Contains("Normal"))
                            {
                                ticket.OutputQuality = OutputQuality.Normal;
                                selectedOutputQuality = "Normal";
                            }
                        }
                        else if (printQuality == "maximum")
                        {
                            selectedOutputQuality = "Highest Available";
                        }
                    }
                }
                catch { }

                var submittedSpoolerJobIds = new List<int>();
                bool spoolerCompletedFast = false;
                string initialSpoolerStatus = "Submitted";

                int remainingCopies = copies;
                for (int loopIdx = 0; loopIdx < submitLoops; loopIdx++)
                {
                    int thisCopies = Math.Min(remainingCopies, copiesPerSubmit);
                    remainingCopies -= thisCopies;

                    string passTitle = submitLoops > 1
                        ? string.Format("{0} (Part {1}/{2})", safeDocTitle, loopIdx + 1, submitLoops)
                        : safeDocTitle;

                    var preIds = SnapshotJobIds(queue);

                    using (var printDoc = new PrintDocument())
                    {
                        printDoc.DocumentName = passTitle;
                        printDoc.PrintController = new StandardPrintController();
                        printDoc.OriginAtMargins = false;

                        printDoc.PrinterSettings.PrinterName = queue.FullName;
                        if (!printDoc.PrinterSettings.IsValid)
                        {
                            throw new HelperException("PRINTER_INVALID", "Windows driver rejected printer settings for: " + queue.FullName);
                        }

                        if (!string.IsNullOrWhiteSpace(outputFilePath))
                        {
                            string outPath = submitLoops > 1
                                ? Path.Combine(Path.GetDirectoryName(outputFilePath) ?? "",
                                    Path.GetFileNameWithoutExtension(outputFilePath) + "_p" + (loopIdx + 1) + Path.GetExtension(outputFilePath))
                                : outputFilePath;
                            string outDir = Path.GetDirectoryName(outPath);
                            if (!string.IsNullOrEmpty(outDir) && !Directory.Exists(outDir))
                                Directory.CreateDirectory(outDir);
                            printDoc.PrinterSettings.PrintToFile = true;
                            printDoc.PrinterSettings.PrintFileName = outPath;
                        }

                        printDoc.PrinterSettings.Copies = (short)thisCopies;
                        printDoc.PrinterSettings.Collate = thisCopies > 1;
                        if (selectedDuplex != Duplex.Simplex || printDoc.PrinterSettings.CanDuplex)
                        {
                            printDoc.PrinterSettings.Duplex = selectedDuplex;
                        }

                        PaperSize matchedPaper = MatchPaperSize(printDoc.PrinterSettings, paperSizeName, paperWidthMm, paperHeightMm);
                        if (matchedPaper != null)
                        {
                            printDoc.DefaultPageSettings.PaperSize = matchedPaper;
                        }
                        else if (!string.IsNullOrWhiteSpace(paperSizeName) && !paperSizeName.Equals("auto", StringComparison.OrdinalIgnoreCase))
                        {
                            warnings.Add(string.Format("Paper size \"{0}\" not directly advertised by \"{1}\"; using printer default.", paperSizeName, queue.FullName));
                        }

                        printDoc.DefaultPageSettings.Margins = new Margins(0, 0, 0, 0);
                        printDoc.DefaultPageSettings.Landscape = docLandscape;

                        // Select highest suitable non-draft PrinterResolution matching targetDpi
                        PrinterResolution chosenRes = SelectPrinterResolution(printDoc.PrinterSettings, printQuality, targetDpi);
                        if (chosenRes != null)
                        {
                            try
                            {
                                printDoc.DefaultPageSettings.PrinterResolution = chosenRes;
                                selectedPrinterResLabel = (chosenRes.X > 0 && chosenRes.Y > 0)
                                    ? (chosenRes.X == chosenRes.Y ? (chosenRes.X + " DPI") : (chosenRes.X + "×" + chosenRes.Y + " DPI"))
                                    : chosenRes.Kind.ToString();
                            }
                            catch
                            {
                                warnings.Add(string.Format("Driver \"{0}\" rejected explicit PrinterResolution; using driver default.", queue.FullName));
                            }
                        }
                        else if (printQuality == "maximum")
                        {
                            warnings.Add(string.Format("Driver \"{0}\" did not expose a selectable high-resolution preset; using driver default.", queue.FullName));
                        }

                        if (colorMode == "grayscale")
                        {
                            try { printDoc.DefaultPageSettings.Color = false; } catch { }
                        }
                        else if (colorMode == "color" && supportsColor)
                        {
                            try { printDoc.DefaultPageSettings.Color = true; } catch { }
                        }

                        int pageIdx = 0;

                        printDoc.QueryPageSettings += (sender, qe) =>
                        {
                            if (pageIdx < pageNumbers.Count && effectiveSides != "duplex" && orientation == "auto")
                            {
                                using (PdfPage p = pdfDoc.GetPage((uint)(pageNumbers[pageIdx] - 1)))
                                {
                                    qe.PageSettings.Landscape = p.Size.Width > p.Size.Height;
                                }
                            }
                            else
                            {
                                qe.PageSettings.Landscape = docLandscape;
                            }
                            qe.PageSettings.Margins = new Margins(0, 0, 0, 0);
                            if (matchedPaper != null)
                                qe.PageSettings.PaperSize = matchedPaper;
                            if (chosenRes != null)
                            {
                                try { qe.PageSettings.PrinterResolution = chosenRes; } catch { }
                            }
                            if (colorMode == "grayscale")
                            {
                                try { qe.PageSettings.Color = false; } catch { }
                            }
                            else if (colorMode == "color" && supportsColor)
                            {
                                try { qe.PageSettings.Color = true; } catch { }
                            }
                        };

                        printDoc.PrintPage += (sender, pe) =>
                        {
                            int pdfPageNum = pageNumbers[pageIdx];
                            pageIdx++;

                            using (PdfPage page = pdfDoc.GetPage((uint)(pdfPageNum - 1)))
                            {
                                // Windows.Data.Pdf page.Size is in DIPs (96 per inch)
                                double pageWInches = page.Size.Width / 96.0;
                                double pageHInches = page.Size.Height / 96.0;

                                var g = pe.Graphics;
                                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                                g.SmoothingMode = SmoothingMode.HighQuality;
                                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                                g.CompositingQuality = CompositingQuality.HighQuality;
                                g.Clear(Color.White);

                                RectangleF targetBounds = pe.PageBounds;
                                bool pageIsLandscape = pageWInches > pageHInches;
                                bool sheetIsLandscape = pe.PageBounds.Width > pe.PageBounds.Height;
                                bool needRotate = (effectiveSides == "duplex" && orientation == "auto" && pageIsLandscape != sheetIsLandscape);

                                double natW100 = needRotate ? (pageHInches * 100.0) : (pageWInches * 100.0);
                                double natH100 = needRotate ? (pageWInches * 100.0) : (pageHInches * 100.0);
                                RectangleF destRect = ComputeDestRect(natW100, natH100, targetBounds, fitMode);

                                var oldClip = g.Clip;
                                if (fitMode == "cover")
                                {
                                    g.SetClip(targetBounds);
                                }

                                // Banded SourceRect rendering eliminates the old 5600px (~479 DPI on A4) downscale cap
                                // while keeping peak RAM safely bounded even at 600, 1200, or 2400 DPI!
                                double renderDpi = targetDpi;
                                bool renderedOk = false;
                                string lastRenderError = null;
                                for (int attempt = 0; attempt < 4 && !renderedOk; attempt++)
                                {
                                    uint destW = (uint)Math.Max(1, Math.Round(pageWInches * renderDpi));
                                    uint destH = (uint)Math.Max(1, Math.Round(pageHInches * renderDpi));
                                    double totalPixels = (double)destW * destH;
                                    const double maxBandPixels = 16000000.0; // ~64 MB RGBA per strip

                                    try
                                    {
                                        if (totalPixels <= maxBandPixels)
                                        {
                                            var options = new PdfPageRenderOptions
                                            {
                                                DestinationWidth = destW,
                                                DestinationHeight = destH,
                                                BackgroundColor = Windows.UI.Color.FromArgb(255, 255, 255, 255)
                                            };
                                            DrawRenderedSlice(page, options, g, destRect, 0.0, 1.0, needRotate);
                                            totalBandsRendered += 1;
                                        }
                                        else
                                        {
                                            int bands = (int)Math.Ceiling(totalPixels / maxBandPixels);
                                            if (bands > 32) bands = 32;
                                            int bandPxHeight = Math.Max(1, (int)Math.Ceiling((double)destH / bands));

                                            for (uint yPx = 0; yPx < destH; yPx += (uint)bandPxHeight)
                                            {
                                                uint sliceH = Math.Min((uint)bandPxHeight, destH - yPx);
                                                double r0 = (double)yPx / destH;
                                                double r1 = (double)(yPx + sliceH) / destH;
                                                double srcY = r0 * page.Size.Height;
                                                double srcH = (r1 - r0) * page.Size.Height;

                                                var options = new PdfPageRenderOptions
                                                {
                                                    SourceRect = new Windows.Foundation.Rect(0.0, srcY, page.Size.Width, srcH),
                                                    DestinationWidth = destW,
                                                    DestinationHeight = sliceH,
                                                    BackgroundColor = Windows.UI.Color.FromArgb(255, 255, 255, 255)
                                                };
                                                DrawRenderedSlice(page, options, g, destRect, r0, r1, needRotate);
                                                totalBandsRendered += 1;
                                            }
                                        }
                                        renderedOk = true;
                                        int achievedDpi = (int)Math.Round(renderDpi);
                                        if (achievedDpi < minEffectiveDpiUsed) minEffectiveDpiUsed = achievedDpi;
                                    }
                                    catch (Exception renderEx)
                                    {
                                        lastRenderError = renderEx.Message;
                                        renderDpi = Math.Max(150.0, renderDpi * 0.7);
                                    }
                                }

                                if (fitMode == "cover")
                                {
                                    g.Clip = oldClip;
                                }

                                if (!renderedOk)
                                {
                                    throw new HelperException("PDF_RENDER_FAILED",
                                        string.Format("Failed to render PDF page {0} at high resolution: {1}", pdfPageNum, lastRenderError ?? "Unknown render error"));
                                }
                                if (Math.Round(renderDpi) < targetDpi)
                                {
                                    warnings.Add(string.Format("Page {0} exceeded safe memory/driver limit at {1} DPI; rendered at {2} DPI instead.", pdfPageNum, targetDpi, (int)Math.Round(renderDpi)));
                                }
                            }

                            pe.HasMorePages = pageIdx < pageNumbers.Count;
                        };

                        printDoc.Print();
                    }

                    // Capture real Windows Spooler Job ID
                    int? foundJobId = null;
                    string foundStatus = null;
                    for (int attempt = 0; attempt < 6; attempt++)
                    {
                        try
                        {
                            queue.Refresh();
                            foreach (var job in queue.GetPrintJobInfoCollection())
                            {
                                using (job)
                                {
                                    if (string.Equals(job.Name, passTitle, StringComparison.OrdinalIgnoreCase) ||
                                        !preIds.Contains(job.JobIdentifier))
                                    {
                                        foundJobId = job.JobIdentifier;
                                        foundStatus = job.JobStatus.ToString();
                                        break;
                                    }
                                }
                            }
                        }
                        catch { }
                        if (foundJobId.HasValue) break;
                        Thread.Sleep(80);
                    }

                    if (foundJobId.HasValue)
                    {
                        submittedSpoolerJobIds.Add(foundJobId.Value);
                        initialSpoolerStatus = foundStatus ?? "Submitted";
                    }
                    else
                    {
                        spoolerCompletedFast = true;
                    }
                }

                return new Dictionary<string, object>
                {
                    { "printerName", queue.FullName },
                    { "jobTitle", safeDocTitle },
                    { "spoolerJobId", submittedSpoolerJobIds.Count > 0 ? (object)submittedSpoolerJobIds[0] : null },
                    { "spoolerJobIds", submittedSpoolerJobIds },
                    { "spoolerCompletedFast", spoolerCompletedFast },
                    { "spoolerStatus", initialSpoolerStatus },
                    { "totalPdfPages", totalPdfPages },
                    { "printedPageCount", pageNumbers.Count },
                    { "printedPages", pageNumbers },
                    { "copies", copies },
                    { "effectiveSides", effectiveSides },
                    { "effectiveBinding", effectiveBinding },
                    { "effectiveOrientation", docLandscape ? "landscape" : "portrait" },
                    { "dpi", minEffectiveDpiUsed },
                    { "targetDpi", targetDpi },
                    { "maxDriverDpi", maxDriverDpi },
                    { "printQuality", printQuality },
                    { "outputQuality", selectedOutputQuality },
                    { "selectedPrinterResolution", selectedPrinterResLabel },
                    { "renderedBands", totalBandsRendered },
                    { "outputFilePath", string.IsNullOrWhiteSpace(outputFilePath) ? null : outputFilePath },
                    { "warnings", warnings }
                };
            }
        }

        private static PrinterResolution SelectPrinterResolution(PrinterSettings ps, string printQuality, int targetDpi)
        {
            PrinterResolution bestNumeric = null;
            int bestDiff = int.MaxValue;
            PrinterResolution qualHigh = null;
            PrinterResolution qualMedium = null;

            try
            {
                foreach (PrinterResolution pr in ps.PrinterResolutions)
                {
                    if (pr.X > 0 && pr.Y > 0)
                    {
                        int axis = Math.Max(pr.X, pr.Y);
                        if (printQuality == "maximum")
                        {
                            // Prefer highest real numeric resolution <= targetDpi (or highest overall)
                            int score = (axis <= targetDpi) ? (targetDpi - axis) : (100000 + (axis - targetDpi));
                            if (score < bestDiff)
                            {
                                bestDiff = score;
                                bestNumeric = pr;
                            }
                        }
                        else
                        {
                            int diff = Math.Abs(axis - targetDpi);
                            if (diff < bestDiff)
                            {
                                bestDiff = diff;
                                bestNumeric = pr;
                            }
                        }
                    }
                    else if (pr.Kind == PrinterResolutionKind.High)
                    {
                        qualHigh = pr;
                    }
                    else if (pr.Kind == PrinterResolutionKind.Medium)
                    {
                        qualMedium = pr;
                    }
                }
            }
            catch { }

            if (bestNumeric != null) return bestNumeric;
            if (printQuality == "standard" && qualMedium != null) return qualMedium;
            if (qualHigh != null) return qualHigh;
            if (qualMedium != null) return qualMedium;
            return null;
        }

        private static void DrawRenderedSlice(
            PdfPage page,
            PdfPageRenderOptions options,
            Graphics g,
            RectangleF destRect,
            double r0,
            double r1,
            bool needRotate)
        {
            using (var ras = new InMemoryRandomAccessStream())
            {
                AwaitAction(page.RenderToStreamAsync(ras, options));
                ulong streamSize = ras.Size;
                ras.Seek(0);
                byte[] pngBytes = new byte[streamSize];
                using (var reader = new DataReader(ras.GetInputStreamAt(0)))
                {
                    AwaitOp(reader.LoadAsync((uint)streamSize));
                    reader.ReadBytes(pngBytes);
                }
                using (var netStream = new MemoryStream(pngBytes, false))
                using (System.Drawing.Image img = System.Drawing.Image.FromStream(netStream, false, false))
                {
                    RectangleF sliceRect;
                    if (needRotate)
                    {
                        img.RotateFlip(RotateFlipType.Rotate90FlipNone);
                        // 90° clockwise maps top-to-bottom source [r0..r1] to right-to-left destination [1-r1 .. 1-r0]
                        float x = destRect.X + (float)((1.0 - r1) * destRect.Width);
                        float w = (float)((r1 - r0) * destRect.Width);
                        sliceRect = new RectangleF(x, destRect.Y, w, destRect.Height);
                    }
                    else
                    {
                        float y = destRect.Y + (float)(r0 * destRect.Height);
                        float h = (float)((r1 - r0) * destRect.Height);
                        sliceRect = new RectangleF(destRect.X, y, destRect.Width, h);
                    }

                    using (var ia = new ImageAttributes())
                    {
                        // TileFlipXY prevents anti-aliased fringe seams at horizontal strip boundaries
                        ia.SetWrapMode(WrapMode.TileFlipXY);
                        var srcRect = new Rectangle(0, 0, img.Width, img.Height);
                        g.DrawImage(
                            img,
                            new[]
                            {
                                new PointF(sliceRect.Left, sliceRect.Top),
                                new PointF(sliceRect.Right, sliceRect.Top),
                                new PointF(sliceRect.Left, sliceRect.Bottom)
                            },
                            srcRect,
                            GraphicsUnit.Pixel,
                            ia);
                    }
                }
            }
        }

        private static RectangleF ComputeDestRect(double naturalW100, double naturalH100, RectangleF bounds, string fitMode)
        {
            if (naturalW100 <= 0 || naturalH100 <= 0)
                return bounds;

            if (fitMode == "actual")
            {
                float w = (float)Math.Min(naturalW100, bounds.Width);
                float h = (float)Math.Min(naturalH100, bounds.Height);
                float scale = (float)Math.Min(w / naturalW100, h / naturalH100);
                float dw = (float)(naturalW100 * scale);
                float dh = (float)(naturalH100 * scale);
                return new RectangleF(bounds.X + (bounds.Width - dw) / 2f, bounds.Y + (bounds.Height - dh) / 2f, dw, dh);
            }

            double scaleX = bounds.Width / naturalW100;
            double scaleY = bounds.Height / naturalH100;
            double ratio = (fitMode == "cover") ? Math.Max(scaleX, scaleY) : Math.Min(scaleX, scaleY);
            float drawW = (float)(naturalW100 * ratio);
            float drawH = (float)(naturalH100 * ratio);
            return new RectangleF(
                bounds.X + (bounds.Width - drawW) / 2f,
                bounds.Y + (bounds.Height - drawH) / 2f,
                drawW,
                drawH
            );
        }

        // -------------------- Spooler Jobs & Cancel --------------------

        private static object GetSpoolerJobs(List<string> printerNames)
        {
            var result = new List<Dictionary<string, object>>();
            var filter = (printerNames != null && printerNames.Count > 0)
                ? new HashSet<string>(printerNames, StringComparer.OrdinalIgnoreCase)
                : null;

            using (var server = new LocalPrintServer())
            {
                var flags = new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections };
                foreach (var q in server.GetPrintQueues(flags))
                {
                    using (q)
                    {
                        if (filter != null && !filter.Contains(q.FullName)) continue;
                        try
                        {
                            q.Refresh();
                            foreach (var j in q.GetPrintJobInfoCollection())
                            {
                                using (j)
                                {
                                    var st = j.JobStatus;
                                    string statusText = BuildJobStatusText(st);
                                    result.Add(new Dictionary<string, object>
                                    {
                                        { "printerName", q.FullName },
                                        { "spoolerJobId", j.JobIdentifier },
                                        { "documentName", j.Name ?? "" },
                                        { "submitter", j.Submitter ?? "" },
                                        { "timeSubmitted", j.TimeJobSubmitted.ToUniversalTime().ToString("o") },
                                        { "numberOfPages", j.NumberOfPages },
                                        { "numberOfPagesPrinted", j.NumberOfPagesPrinted },
                                        { "jobSize", j.JobSize },
                                        { "statusText", statusText },
                                        { "isPrinting", j.IsPrinting },
                                        { "isPaused", j.IsPaused },
                                        { "isInError", j.IsInError },
                                        { "isPaperOut", j.IsPaperOut },
                                        { "isOffline", j.IsOffline },
                                        { "isDeleting", j.IsDeleting },
                                        { "isDeleted", j.IsDeleted },
                                        { "isPrinted", j.IsPrinted },
                                        { "isCompleted", j.IsCompleted },
                                        { "isSpooling", j.IsSpooling },
                                        { "isUserInterventionRequired", j.IsUserInterventionRequired }
                                    });
                                }
                            }
                        }
                        catch { }
                    }
                }
            }

            return new Dictionary<string, object> { { "jobs", result } };
        }

        private static string BuildJobStatusText(PrintJobStatus st)
        {
            if (st == PrintJobStatus.None) return "Queued";
            var parts = new List<string>();
            if ((st & PrintJobStatus.Error) != 0) parts.Add("Error");
            if ((st & PrintJobStatus.PaperOut) != 0) parts.Add("Paper Out");
            if ((st & PrintJobStatus.Offline) != 0) parts.Add("Offline");
            if ((st & PrintJobStatus.UserIntervention) != 0) parts.Add("Attention Needed");
            if ((st & PrintJobStatus.Deleting) != 0) parts.Add("Cancelling");
            if ((st & PrintJobStatus.Deleted) != 0) parts.Add("Cancelled");
            if ((st & PrintJobStatus.Paused) != 0) parts.Add("Paused");
            if ((st & PrintJobStatus.Printing) != 0) parts.Add("Printing");
            if ((st & PrintJobStatus.Spooling) != 0) parts.Add("Spooling");
            if ((st & PrintJobStatus.Printed) != 0) parts.Add("Spooler Printed");
            if ((st & PrintJobStatus.Completed) != 0) parts.Add("Completed");
            if ((st & PrintJobStatus.Retained) != 0) parts.Add("Retained");
            return parts.Count > 0 ? string.Join(", ", parts) : st.ToString();
        }

        private static object CancelSpoolerJob(string printerName, int spoolerJobId)
        {
            using (var server = new LocalPrintServer())
            using (var q = OpenPrintQueue(server, printerName))
            {
                if (q == null)
                    throw new HelperException("PRINTER_NOT_FOUND", "Printer not found: " + printerName);

                q.Refresh();
                foreach (var j in q.GetPrintJobInfoCollection())
                {
                    using (j)
                    {
                        if (j.JobIdentifier == spoolerJobId)
                        {
                            try
                            {
                                j.Cancel();
                                return new Dictionary<string, object>
                                {
                                    { "cancelled", true },
                                    { "spoolerJobId", spoolerJobId },
                                    { "printerName", q.FullName },
                                    { "message", "Cancel signal sent to Windows Print Spooler." }
                                };
                            }
                            catch (Exception ex)
                            {
                                return new Dictionary<string, object>
                                {
                                    { "cancelled", false },
                                    { "spoolerJobId", spoolerJobId },
                                    { "printerName", q.FullName },
                                    { "message", "Could not cancel spooler job: " + ex.Message }
                                };
                            }
                        }
                    }
                }

                return new Dictionary<string, object>
                {
                    { "cancelled", false },
                    { "spoolerJobId", spoolerJobId },
                    { "printerName", q.FullName },
                    { "message", "Job is no longer present in the Windows Print Spooler (it may have already finished printing or been removed)." }
                };
            }
        }

        // -------------------- JSON Helpers --------------------

        private static string GetString(Dictionary<string, object> d, string key, string fallback)
        {
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return fallback;
            return Convert.ToString(v);
        }

        private static int GetInt(Dictionary<string, object> d, string key, int fallback)
        {
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return fallback;
            int n;
            return int.TryParse(Convert.ToString(v), out n) ? n : fallback;
        }

        private static double? GetNullableDouble(Dictionary<string, object> d, string key)
        {
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return null;
            double n;
            return double.TryParse(Convert.ToString(v), out n) ? (double?)n : null;
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool fallback)
        {
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return fallback;
            bool b;
            return bool.TryParse(Convert.ToString(v), out b) ? b : fallback;
        }

        private static List<string> GetStringList(Dictionary<string, object> d, string key)
        {
            var list = new List<string>();
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return list;
            var enumerable = v as System.Collections.IEnumerable;
            if (enumerable == null || v is string) return list;
            foreach (var item in enumerable)
            {
                if (item != null)
                {
                    string s = Convert.ToString(item);
                    if (!string.IsNullOrWhiteSpace(s)) list.Add(s);
                }
            }
            return list;
        }

        private sealed class HelperException : Exception
        {
            public string Code { get; private set; }
            public object Details { get; private set; }

            public HelperException(string code, string message, object details = null) : base(message)
            {
                Code = code;
                Details = details;
            }
        }
    }
}

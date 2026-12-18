using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;

namespace SessionOrganiser;

/// <summary>
/// Sends files and folders to the Windows Recycle Bin, so what the purge removes
/// can be put back from there (see <see cref="SessionPurger"/>). The shell's own
/// delete: no confirmation, no progress window, no error dialog — the purge says
/// what happened in the board instead. One exception is left on purpose: if
/// Windows can't recycle something (a Recycle Bin too small for it, a drive that
/// has none) it asks before deleting it for good, rather than doing so silently.
/// </summary>
public static class RecycleBin
{
    /// <summary>Recycle <paramref name="paths"/> in one operation. Null when it
    /// went through, else why not, in words.</summary>
    public static string? Send(IReadOnlyList<string> paths)
    {
        if (paths.Count == 0) return null;
        if (!OperatingSystem.IsWindows()) return "the Recycle Bin is only on Windows";
        return SendOnWindows(paths);
    }

    [SupportedOSPlatform("windows")]
    private static string? SendOnWindows(IReadOnlyList<string> paths)
    {
        // A list of full paths, each ended by a null and the whole list by another:
        // the shape SHFileOperation reads. Full, because a relative path would be
        // taken against the process's current folder.
        var from = string.Concat(paths.Select(p => Path.GetFullPath(p) + '\0')) + '\0';
        var op = new ShFileOpStruct
        {
            Func = FoDelete,
            From = from,
            Flags = FofAllowUndo | FofNoConfirmation | FofSilent | FofNoErrorUi | FofWantNukeWarning,
        };
        var rc = SHFileOperation(ref op);
        if (rc != 0) return $"Windows refused (SHFileOperation error 0x{rc:X})";
        if (op.AnyOperationsAborted) return "Windows stopped before it finished";
        return null;
    }

    private const uint FoDelete = 0x0003;
    private const ushort FofSilent = 0x0004;
    private const ushort FofNoConfirmation = 0x0010;
    private const ushort FofAllowUndo = 0x0040;
    private const ushort FofNoErrorUi = 0x0400;
    private const ushort FofWantNukeWarning = 0x4000;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ShFileOpStruct
    {
        public IntPtr Hwnd;
        public uint Func;
        public string From;
        public string? To;
        public ushort Flags;
        [MarshalAs(UnmanagedType.Bool)] public bool AnyOperationsAborted;
        public IntPtr NameMappings;
        public string? ProgressTitle;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, EntryPoint = "SHFileOperationW")]
    private static extern int SHFileOperation(ref ShFileOpStruct lpFileOp);
}

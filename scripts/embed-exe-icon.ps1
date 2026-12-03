param(
  [Parameter(Mandatory=$true)][string]$ExePath,
  [Parameter(Mandatory=$true)][string]$IcoPath
)
$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;

public static class ExeIconEmbedder {
  private const uint LOAD_LIBRARY_AS_DATAFILE = 0x00000002;
  private const int RT_ICON = 3;
  private const int RT_GROUP_ICON = 14;
  private const ushort LANG_EN_US = 1033;

  private delegate bool EnumResNameProc(IntPtr hModule, IntPtr lpszType, IntPtr lpszName, IntPtr lParam);
  private delegate bool EnumResLangProc(IntPtr hModule, IntPtr lpszType, IntPtr lpszName, ushort wIDLanguage, IntPtr lParam);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern IntPtr LoadLibraryExW(string lpFileName, IntPtr hFile, uint dwFlags);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool FreeLibrary(IntPtr hModule);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool EnumResourceNamesW(IntPtr hModule, IntPtr lpszType, EnumResNameProc lpEnumFunc, IntPtr lParam);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool EnumResourceLanguagesW(IntPtr hModule, IntPtr lpszType, IntPtr lpszName, EnumResLangProc lpEnumFunc, IntPtr lParam);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern IntPtr BeginUpdateResourceW(string pFileName, bool bDeleteExistingResources);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool UpdateResourceW(IntPtr hUpdate, IntPtr lpType, IntPtr lpName, ushort wLanguage, byte[] lpData, uint cbData);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool UpdateResourceW(IntPtr hUpdate, IntPtr lpType, string lpName, ushort wLanguage, byte[] lpData, uint cbData);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool EndUpdateResourceW(IntPtr hUpdate, bool fDiscard);

  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  private static extern void SHChangeNotify(uint wEventId, uint uFlags, string dwItem1, IntPtr dwItem2);

  [DllImport("shell32.dll")]
  private static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

  private static bool IsIntResource(IntPtr ptr) {
    return ((ulong)ptr >> 16) == 0;
  }

  public static void Embed(string exePath, string icoPath) {
    byte[] ico = File.ReadAllBytes(icoPath);
    if (ico.Length < 6 || BitConverter.ToUInt16(ico, 0) != 0 || BitConverter.ToUInt16(ico, 2) != 1)
      throw new InvalidDataException("Invalid ICO file");
    ushort count = BitConverter.ToUInt16(ico, 4);
    if (count == 0) throw new InvalidDataException("Empty ICO file");

    // 1. Discover existing RT_GROUP_ICON and RT_ICON entries so we overwrite/clear Electron's icon cleanly
    var existingGroupIds = new List<Tuple<object, ushort>>();
    var existingIconIds = new List<Tuple<object, ushort>>();
    IntPtr hMod = LoadLibraryExW(exePath, IntPtr.Zero, LOAD_LIBRARY_AS_DATAFILE);
    if (hMod != IntPtr.Zero) {
      try {
        EnumResourceNamesW(hMod, (IntPtr)RT_GROUP_ICON, (m, t, name, lp) => {
          object key = IsIntResource(name) ? (object)(int)name : Marshal.PtrToStringUni(name);
          EnumResourceLanguagesW(m, t, name, (m2, t2, n2, lang, lp2) => {
            existingGroupIds.Add(Tuple.Create(key, lang));
            return true;
          }, IntPtr.Zero);
          return true;
        }, IntPtr.Zero);
        EnumResourceNamesW(hMod, (IntPtr)RT_ICON, (m, t, name, lp) => {
          object key = IsIntResource(name) ? (object)(int)name : Marshal.PtrToStringUni(name);
          EnumResourceLanguagesW(m, t, name, (m2, t2, n2, lang, lp2) => {
            existingIconIds.Add(Tuple.Create(key, lang));
            return true;
          }, IntPtr.Zero);
          return true;
        }, IntPtr.Zero);
      } finally {
        FreeLibrary(hMod);
      }
    }

    object primaryGroupKey = existingGroupIds.Count > 0 ? existingGroupIds[0].Item1 : (object)1;
    ushort primaryLang = existingGroupIds.Count > 0 ? existingGroupIds[0].Item2 : LANG_EN_US;

    // 2. Build GRPICONDIR + GRPICONDIRENTRY[]
    var grpStream = new MemoryStream();
    var bw = new BinaryWriter(grpStream);
    bw.Write((ushort)0);     // reserved
    bw.Write((ushort)1);     // type = icon
    bw.Write(count);         // count

    var iconPayloads = new List<byte[]>();
    for (int i = 0; i < count; i++) {
      int dirOff = 6 + i * 16;
      byte w = ico[dirOff + 0];
      byte h = ico[dirOff + 1];
      byte colorCount = ico[dirOff + 2];
      byte reserved = ico[dirOff + 3];
      ushort planes = BitConverter.ToUInt16(ico, dirOff + 4);
      ushort bitCount = BitConverter.ToUInt16(ico, dirOff + 6);
      uint bytesInRes = BitConverter.ToUInt32(ico, dirOff + 8);
      uint imageOffset = BitConverter.ToUInt32(ico, dirOff + 12);

      byte[] img = new byte[bytesInRes];
      Array.Copy(ico, imageOffset, img, 0, bytesInRes);
      iconPayloads.Add(img);

      bw.Write(w);
      bw.Write(h);
      bw.Write(colorCount);
      bw.Write(reserved);
      bw.Write(planes);
      bw.Write(bitCount);
      bw.Write(bytesInRes);
      bw.Write((ushort)(i + 1)); // RT_ICON id (1..count)
    }
    byte[] grpBytes = grpStream.ToArray();

    // 3. Apply updates via BeginUpdateResourceW
    IntPtr hUpd = BeginUpdateResourceW(exePath, false);
    if (hUpd == IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    bool committed = false;
    try {
      // Remove existing icons & groups first
      foreach (var item in existingIconIds) {
        if (item.Item1 is int) UpdateResourceW(hUpd, (IntPtr)RT_ICON, (IntPtr)(int)item.Item1, item.Item2, null, 0);
        else UpdateResourceW(hUpd, (IntPtr)RT_ICON, (string)item.Item1, item.Item2, null, 0);
      }
      foreach (var item in existingGroupIds) {
        if (item.Item1 is int) UpdateResourceW(hUpd, (IntPtr)RT_GROUP_ICON, (IntPtr)(int)item.Item1, item.Item2, null, 0);
        else UpdateResourceW(hUpd, (IntPtr)RT_GROUP_ICON, (string)item.Item1, item.Item2, null, 0);
      }

      // Write new RT_ICON frames
      for (int i = 0; i < iconPayloads.Count; i++) {
        if (!UpdateResourceW(hUpd, (IntPtr)RT_ICON, (IntPtr)(i + 1), primaryLang, iconPayloads[i], (uint)iconPayloads[i].Length))
          throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      }

      // Write primary RT_GROUP_ICON
      bool ok = (primaryGroupKey is int)
        ? UpdateResourceW(hUpd, (IntPtr)RT_GROUP_ICON, (IntPtr)(int)primaryGroupKey, primaryLang, grpBytes, (uint)grpBytes.Length)
        : UpdateResourceW(hUpd, (IntPtr)RT_GROUP_ICON, (string)primaryGroupKey, primaryLang, grpBytes, (uint)grpBytes.Length);
      if (!ok) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());

      if (!EndUpdateResourceW(hUpd, false))
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      committed = true;
    } finally {
      if (!committed) EndUpdateResourceW(hUpd, true);
    }
    // Notify Windows Shell / Explorer to invalidate stale cached icon for this exe
    SHChangeNotify(0x00002000, 0x0005, exePath, IntPtr.Zero); // SHCNE_UPDATEITEM | SHCNF_PATHW
    SHChangeNotify(0x08000000, 0x0000, IntPtr.Zero, IntPtr.Zero); // SHCNE_ASSOCCHANGED | SHCNF_IDLIST
  }
}
"@

Add-Type -TypeDefinition $code
[ExeIconEmbedder]::Embed((Resolve-Path $ExePath).Path, (Resolve-Path $IcoPath).Path)
Write-Output "Embedded icon into $ExePath"

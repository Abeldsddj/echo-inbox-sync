param([string]$InboxDir, [switch]$Uninstall, [switch]$DryRun, [string]$DownloadsDir)
$ErrorActionPreference = 'Stop'
$code = 0
function Say([string]$message) {
    if ($DryRun) { Write-Host "[试运行] $message" } else { Write-Host $message }
}
function Select-Folder([string]$prompt) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    try {
        $dialog.Description = $prompt
        if ($dialog.ShowDialog() -eq 'OK') { return $dialog.SelectedPath }
    } finally { $dialog.Dispose() }
}
function Configure-Mover {
    Say 'Echo 字幕归档 · 文件夹搬运设置'
    $taskName = 'EchoInboxSyncMover'
    $stateDir = if ($env:ECHO_INBOX_SYNC_HOME) { $env:ECHO_INBOX_SYNC_HOME } else { Join-Path $env:USERPROFILE '.echo_inbox_sync' }
    $shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) "$taskName.lnk"
    if ($Uninstall) {
        if (!$DryRun) {
            if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
                Stop-ScheduledTask -TaskName $taskName
                Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
            }
            if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut }
            $moverPath = Join-Path $stateDir 'inbox_mover.py'
            Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" | Where-Object {
                $_.CommandLine -and $_.CommandLine.Contains('"' + $moverPath + '"')
            } | ForEach-Object { Stop-Process -Id $_.ProcessId }
        }
        Say '已停止后台搬运并取消开机自启。已经归档的字幕文件都完好保留，不会删除（设置文件留在你个人文件夹下的 .echo_inbox_sync 文件夹里）。'
        return
    }
    $python = $null
    foreach ($candidate in 'python','py') {
        if (!(Get-Command $candidate -ErrorAction SilentlyContinue)) { continue }
        $binary = & $candidate -c 'import sys; assert sys.version_info[:2]>=(3,11); print(sys.executable)' 2>$null
        if ($LASTEXITCODE -eq 0 -and $binary) { $python = $binary; break }
    }
    if (!$python) { throw '❌ 电脑上还没有找到 Python 3.11 或更新版本。请先打开 https://www.python.org/downloads/ 下载安装，安装界面底部务必勾选「Add python.exe to PATH」，装好后重新打开窗口再运行一次。（不想安装 Python 的话，可以跳过这一步，在扩展设置里选「直接存到『下载/inbox』」）' }
    $version = & $python -c 'import platform;print(platform.python_version())'
    Say "① 检查 Python……已找到 Python ${version}（${python}）"
    if (!$InboxDir) {
        Say '② 请在弹出的窗口里选择你要存放字幕的文件夹……'
        $InboxDir = Select-Folder '请选择你要存放字幕的文件夹'
        if (!$InboxDir) { Say '已取消，没有做任何改动。'; return }
        if (!$DownloadsDir) {
            Say '请再选一次浏览器的下载文件夹。打开 Chrome 或 Edge 的「设置 → 下载」，按里面显示的位置选择。'
            $DownloadsDir = Select-Folder '请选择浏览器设置中显示的下载文件夹'
            if (!$DownloadsDir) { Say '已取消，没有做任何改动。'; return }
        }
    }
    Say "   字幕存放文件夹：$InboxDir"
    $config = Join-Path $stateDir 'config.json'
    $target = Join-Path $stateDir 'inbox_mover.py'
    $pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
    $argsLine = '"' + $target + '" --config "' + $config + '"'
    $existing = Test-Path -LiteralPath $config
    $configArgs = @('--config', $config, '--set-inbox', $InboxDir)
    if ($DownloadsDir) {
        Say "   浏览器下载文件夹：$DownloadsDir"
        $configArgs += @('--downloads-dir', $DownloadsDir)
    }
    if (!$DryRun) {
        if (!(Test-Path -LiteralPath $pythonw)) { throw '找不到 Python 的后台运行程序，请重新安装 Python。' }
        $source = Join-Path $PSScriptRoot 'inbox_mover.py'
        & $python $source @configArgs
        if ($LASTEXITCODE -ne 0) { throw '保存存放文件夹设置失败。' }
        Copy-Item -LiteralPath $source -Destination $target -Force
        try {
            $action = New-ScheduledTaskAction -Execute $pythonw -Argument $argsLine
            $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
            $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
            $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
            Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -User $user -Force | Out-Null
        } catch {
            $shell = New-Object -ComObject WScript.Shell
            $link = $shell.CreateShortcut($shortcut)
            $link.TargetPath = $pythonw
            $link.Arguments = $argsLine
            $link.Save()
            Start-Process -FilePath $pythonw -ArgumentList $argsLine
            $fallback = $true
        }
        if (!$fallback) {
            if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut }
            Stop-ScheduledTask -TaskName $taskName
            Start-ScheduledTask -TaskName $taskName
        }
    }
    if ($existing) { Say '③ 更新设置……完成' } else { Say '③ 保存设置……完成' }
    Say '④ 设置开机后台运行（平时不会弹出黑框）……完成'
    Say "做完这一步，新字幕就会自动放进：$InboxDir/<课程号>/"
    Say '以后想换文件夹：重新运行本安装文件即可。'
    Say '想卸载：在本文件所在文件夹空白处按住 Shift 点右键，打开终端或 PowerShell，输入 .\choose_inbox_and_install.ps1 -Uninstall 并按回车。'
}
try { Configure-Mover } catch { Write-Host $_.Exception.Message; $code = 1 }
finally { Write-Host '按回车键关闭窗口。'; [void](Read-Host) }
exit $code

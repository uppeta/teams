# Ubuntu（10.0.1.52）自動部署

推 `v<版本>` tag（例 `v0.9.9-uppeta.2`）→ `.github/workflows/release-uppeta.yml` 測試、打包、發 Release →
`deploy` job 在 ops 的自架 runner（`github-runner-teams`，標籤 `teams-deploy`）執行 `ssh teams-deploy "deploy <版本>"`。

- runner 只送「版本號」。Ubuntu 自己到 GitHub Release 下載 tgz 並核對 sha256，所以 runner 就算被濫用，也只能部署已發布的版本或回滾。
- `teams-deploy` 帳號的 key 被 `uppeta-teams-ci-gate` 限定，只能 `status`、`deploy <版本>`、`rollback`；sudoers 只允許它跑 `/usr/local/sbin/uppeta-teams-deploy`。
- 部署前停服務、備份 `/home/hive/.superhive/hive.sqlite*` 到 `backups/`（保留 10 份），`/health` 版本對不上就退回原版。
- 版本放 `/opt/uppeta-teams/releases/v<版本>`，`current` 符號連結指向線上版，`previous` 檔記上一版。

## 手動操作

```bash
ssh herdr-ops 'curl -s http://127.0.0.1:8787/health'
osudo herdr '/usr/local/sbin/uppeta-teams-deploy status'
osudo herdr '/usr/local/sbin/uppeta-teams-deploy deploy 0.9.9-uppeta.2'
osudo herdr '/usr/local/sbin/uppeta-teams-deploy rollback'   # 不還原資料庫
```

## 改了這裡的腳本

`uppeta-teams-deploy`、`uppeta-teams-ci-gate` 在 repo 外執行，改完要重裝：

```bash
tar --no-xattrs -cf - -C deploy/ubuntu uppeta-teams-deploy uppeta-teams-ci-gate | ssh herdr-ops 'mkdir -p /tmp/ut && tar xf - -C /tmp/ut'
osudo herdr 'install -m 755 -o root -g root /tmp/ut/uppeta-teams-deploy /tmp/ut/uppeta-teams-ci-gate /usr/local/sbin/'
```

runner 設定在 `deploy/github-runner/`（ops：`~/github-runner-teams/`）。

## 重裝 systemd 服務

對外網址不寫在 repo。先在主機建 `/etc/uppeta-teams.env`，內容一行 `HIVE_PUBLIC_ADDRESS=https://<對外網址>`，再安裝 `uppeta-teams.service` 並 `systemctl daemon-reload`。缺這個檔服務不會啟動。

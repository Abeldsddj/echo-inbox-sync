# echo-inbox-sync

面向普通学生的本地课程录像字幕无感自动归档工具（Windows / macOS）。

当用户在 Chrome / Edge 浏览器正常登录并使用 Canvas（如 ANU Canvas）时，扩展在后台自动发现本学期在修课程的 EchoVideo（`echo360.net.au`）官方文字稿入口，增量导出新课官方 `.txt`（可选 `.vtt`）字幕并自动重命名为 `YYYY-MM-DD_<CourseCode>_<Title>.txt`；配合零依赖本地守护脚本，按课程号自动原子归档至用户自选的 `<inbox>/<CourseCode>/` 目录（如 `inbox/IS5540/`、`inbox/MGMT7250/`）。

详见：
- 需求说明书：[docs/01_product_requirements.md](docs/01_product_requirements.md)
- 技术开发方案：[docs/02_technical_development_plan.md](docs/02_technical_development_plan.md)

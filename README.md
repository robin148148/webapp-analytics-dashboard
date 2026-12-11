# Web-App & GitHub Analytics Radar

Dashboard tổng hợp tự động theo dõi:
- **Lượt truy cập Web-App thực tế (Live)**: Thu thập qua Cloudflare Worker + D1 (`https://webapp-tracker.sunnyrobin148.workers.dev`).
- **GitHub Traffic (Views, Clones, Stars, Forks, Referrers)**: Tự động gom mỗi 6 giờ qua GitHub Actions cho cả `robin148148` và `leememory292-crypto`, lưu dồn lịch sử lâu dài vượt giới hạn 14 ngày của GitHub.

## Gắn tracking vào Web-App bất kỳ (GitHub Pages, Netlify, Cloudflare, Vercel...)

Dán 1 dòng sau vào trước thẻ `</body>` trong file `index.html`:

```html
<script defer src="https://webapp-tracker.sunnyrobin148.workers.dev/t.js" data-site="ten-nhom/ten-app"></script>
```

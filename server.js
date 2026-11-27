// Local preview of GrocerSheep (the same files GitHub Pages publishes from /docs).
// The app runs entirely in the browser, so this only serves static files.
const path = require('path');
const express = require('express');

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.use(express.static(path.join(__dirname, 'docs')));

app.listen(PORT, () => {
  console.log(`🐑 GrocerSheep preview at http://localhost:${PORT}`);
});

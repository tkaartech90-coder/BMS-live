const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static('../'));

let users = [
  { username: 'saravana12', password: '1234' }
];

app.post('/api/register', (req, res) => {
  const { username, password } = req.body;
  if (users.find(u => u.username === username)) {
    return res.json({ success: false, message: 'User already exists' });
  }
  users.push({ username, password });
  res.json({ success: true, message: 'Register completed' });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = users.find(u => u.username === username && u.password === password);
  if (user) {
    res.json({ success: true, message: 'Login success' });
  } else {
    res.json({ success: false, message: 'Username / Password wrong' });
  }
});

function makePack(id) {
  const cells = Array.from({ length: 16 }, () =>
    (3.0 + Math.random() * 0.4).toFixed(2)
  );
  const voltage = cells.reduce((a, b) => a + parseFloat(b), 0).toFixed(1);
  return {
    id,
    voltage: voltage + ' V',
    current: (10 + Math.random() * 5).toFixed(1) + ' A',
    temperature: (30 + Math.random() * 5).toFixed(1) + ' °C',
    cells
  };
}

app.get('/api/packs', (req, res) => {
  const packs = Array.from({ length: 19 }, (_, i) => makePack(i + 1));
  res.json(packs);
});

app.get('/api/pack/:id', (req, res) => {
  res.json(makePack(parseInt(req.params.id)));
});

app.get('/api/master', (req, res) => {
  res.json({
    voltage: '1020 V',
    current: '12.5 A',
    temperature: '32.5 °C'
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('BMS Backend running on port ' + PORT);
});
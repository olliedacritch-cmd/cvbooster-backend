/**
Simple Express backend for CVBooster.
Routes:
 - POST /create-checkout-session  (creates Stripe Checkout session)
 - POST /upload                   (handles file upload or text; calls OpenAI to restructure & enhance)
 - GET  /download/:filename       (serves generated files)
Environment variables in .env:
OPENAI_API_KEY, STRIPE_SECRET_KEY, STRIPE_PUBLIC_KEY, FRONTEND_URL, BACKEND_URL
*/
require('dotenv').config();
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const Stripe = require('stripe');
const { OpenAI } = require('openai');

const app = express();
app.use(express.json());
app.use(express.urlencoded({extended:true}));

const STORAGE_DIR = path.join(__dirname, 'storage');
if(!fs.existsSync(STORAGE_DIR)) fs.mkdirSync(STORAGE_DIR);

const upload = multer({ dest: path.join(__dirname,'storage') });

const stripe = Stripe(process.env.STRIPE_SECRET_KEY || '');
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY || '' });

app.post('/create-checkout-session', async (req, res) => {
  try{
    const domain = process.env.FRONTEND_URL || 'http://localhost:5173';
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'payment',
      line_items: [{price_data:{currency:'usd',product_data:{name:'CV Enhancement'},unit_amount:300},quantity:1}],
      success_url: domain + '/success.html',
      cancel_url: domain + '/cancel.html',
    });
    res.json({sessionId: session.id, url: session.url});
  }catch(err){
    console.error(err);
    res.status(500).json({error: err.message});
  }
});

app.post('/upload', upload.single('file'), async (req, res) => {
  /**
   Accepts:
    - cvtext (string) OR file (uploaded file)
    - email (optional)
    - test (optional) '1' to use test mode (non-paid)
   Returns JSON with processed_text and download_url (if generated)
  */
  try{
    const email = req.body.email || '';
    const test = req.body.test === '1';
    let rawText = req.body.cvtext || '';

    if(req.file && !rawText){
      // try to extract text from common files - for now, if .txt or .md we read, else we note filename
      const fpath = req.file.path;
      const original = req.file.originalname;
      if(original.toLowerCase().endsWith('.txt')){
        rawText = fs.readFileSync(fpath, 'utf8');
      } else {
        rawText = `Uploaded file: ${original}. (Binary file - to convert, download and preview locally).`;
      }
    }

    if(!rawText || rawText.trim().length < 20){
      rawText = rawText + "\n\nUser did not provide plain CV text; minimal content used.";
    }

    // Build prompt for restructuring & enhancing CV
    const systemPrompt = "You are a talented professional resume writer. Restructure the following CV into a modern, concise, achievement-oriented format. Keep the user's contact details intact if present. Preserve factual information, improve clarity, grammar, and impact. Provide both a clean text version and suggested bulleted sections (Summary, Experience, Education, Skills).";
    const userPrompt = "Please rewrite and restructure this CV. Output a 'TEXT' section and a 'BULLETS' section.\n\nCV START:\n" + rawText + "\n\nCV END.";

    // Call OpenAI (chat completions)
    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        {role: 'system', content: systemPrompt},
        {role: 'user', content: userPrompt}
      ],
      max_tokens: 1200
    });

    const processed = completion.choices && completion.choices[0] && completion.choices[0].message && completion.choices[0].message.content
                      ? completion.choices[0].message.content
                      : "Unable to generate. OpenAI returned nothing.";

    // Save processed text to a file
    const filename = 'processed_' + Date.now() + '.txt';
    const outpath = path.join(STORAGE_DIR, filename);
    fs.writeFileSync(outpath, processed, 'utf8');

    // Provide a simple download URL
    const host = process.env.BACKEND_URL || (req.protocol + '://' + req.get('host'));
    const downloadUrl = host + '/download/' + filename;

    res.json({processed_text: processed, download_url: downloadUrl});
  }catch(err){
    console.error('Upload error', err);
    res.status(500).json({error: err.message});
  }
});

app.get('/download/:filename', (req, res) => {
  const fn = req.params.filename;
  const p = path.join(STORAGE_DIR, fn);
  if(!fs.existsSync(p)) return res.status(404).send('Not found');
  res.download(p);
});

const port = process.env.PORT || 5500;
app.listen(port, ()=>console.log('Server listening on port', port));
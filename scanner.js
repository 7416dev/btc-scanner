const { google } = require('googleapis');

const SPREADSHEET_ID = process.env.SPREADSHEET_ID;
const SHEET_NAME = 'Wallet Database';

// Authenticate using GitHub Secret
const auth = new google.auth.GoogleAuth({
  credentials: JSON.parse(process.env.GCP_CREDENTIALS),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

const satToBtc = (sat) => sat / 1e8;

async function scanWallets() {
  console.log(`[${new Date().toISOString()}] Starting scan cycle...`);

  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_NAME}!A2:N100`,
    });

    const rows = res.data.values;
    if (!rows || rows.length === 0) return console.log('No data found.');

    const scanTime = new Date().toISOString().replace('T', ' ').substring(0, 19);
    let updatedRows = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const address = row[2]; // Column C (Index 2)
      
      if (!address || !address.trim()) continue;

      let confirmed = 0, unconfirmed = 0, total = 0;
      let status = 'Empty';
      let errorMsg = '';

      try {
        const response = await fetch(`https://mempool.space/api/address/${address.trim()}`);
        
        if (response.status === 200) {
          const data = await response.json();
          const cs = data.chain_stats;
          const ms = data.mempool_stats;

          confirmed = satToBtc(cs.funded_txo_sum - cs.spent_txo_sum);
          unconfirmed = satToBtc(ms.funded_txo_sum - ms.spent_txo_sum);
          total = confirmed + unconfirmed;
          
          if (total > 0) status = unconfirmed > 0 ? 'Pending' : 'Active';
        } else if (response.status === 404) {
          status = 'Empty'; // 404 means 0 balance, not an error
        } else {
          errorMsg = `Mempool HTTP ${response.status}`;
        }
      } catch (err) {
        errorMsg = `Fetch error: ${err.message}`;
      }

      // Update row arrays
      rows[i][5] = total;               // F: Total Balance
      rows[i][6] = confirmed;           // G: Confirmed Balance
      rows[i][7] = unconfirmed;         // H: Unconfirmed Balance
      rows[i][9] = scanTime;            // J: Last Scanned
      rows[i][10] = status;             // K: Wallet Status
      rows[i][13] = errorMsg;           // N: Error Message

      updatedRows++;
      await new Promise(r => setTimeout(r, 200)); 
    }

    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_NAME}!A2:N${updatedRows + 1}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: rows },
    });

    console.log(`[${new Date().toISOString()}] Scan complete! Updated ${updatedRows} rows.`);

  } catch (error) {
    console.error('Error during scan:', error);
  }
}

scanWallets();

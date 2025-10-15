import React, { useState, useEffect } from "react";
import { Connection, PublicKey, clusterApiUrl, Transaction, Keypair, SystemProgram } from "@solana/web3.js";
import { AnchorProvider, Program, web3, BN } from "@coral-xyz/anchor";
import { 
  getAssociatedTokenAddress,
  createInitializeMintInstruction,
  TOKEN_PROGRAM_ID,
  MINT_SIZE,
  getMinimumBalanceForRentExemptMint
} from "@solana/spl-token";
import "tailwindcss";

const programID = new PublicKey("AQxr61FzvJSA8YCMdwsmgSSnTKD28qH3ozZoHriCiXGo");
const network = clusterApiUrl("devnet");
const opts = {
  preflightCommitment: "processed",
};

export default function App() {
  const [walletAddress, setWalletAddress] = useState(null);
  const [program, setProgram] = useState(null);
  const [loading, setLoading] = useState(false);
  const [buyAmount, setBuyAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [tokenMintInput, setTokenMintInput] = useState("");
  const [tokenMint, setTokenMint] = useState("");
  const [price, setPrice] = useState("10000000");
  const [status, setStatus] = useState("");
  const [saleInfo, setSaleInfo] = useState(null);
  const [ownerWallet, setOwnerWallet] = useState(null);
  const [treasuryBalance, setTreasuryBalance] = useState(0);

  const connectWallet = async () => {
    try {
      const { solana } = window;
      if (solana && solana.isPhantom) {
        const response = await solana.connect();
        setWalletAddress(response.publicKey.toString());
        setStatus("Wallet connected successfully!");
        await loadProgram();
      } else {
        alert("Please install Phantom Wallet");
      }
    } catch (err) {
      console.error("Wallet connect error:", err);
      setStatus("Failed to connect wallet");
    }
  };

  const disconnectWallet = async () => {
    try {
      await window.solana.disconnect();
      setWalletAddress(null);
      setSaleInfo(null);
      setOwnerWallet(null);
      setTokenMint("");
      setTokenMintInput("");
      setStatus("");
    } catch (err) {
      console.error("Disconnect error:", err);
    }
  };

  const loadProgram = async () => {
    try {
      const connection = new Connection(network, opts.preflightCommitment);
      const provider = new AnchorProvider(connection, window.solana, opts);
      
      const idl = await Program.fetchIdl(programID, provider);
      
      if (!idl) {
        setStatus("IDL not found on-chain!");
        return;
      }
      
      const prog = new Program(idl, provider);
      setProgram(prog);
      setStatus("Program loaded successfully!");
    } catch (err) {
      console.error("Error loading program:", err);
      setStatus(`Error loading program: ${err.message}`);
    }
  };

  const getTreasuryBalance = async (mintAddress) => {
    try {
      const connection = new Connection(network, opts.preflightCommitment);
      const tokenMintPubkey = new PublicKey(mintAddress);

      const [treasuryPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("treasury"), tokenMintPubkey.toBuffer()],
        programID
      );

      const balance = await connection.getBalance(treasuryPda);
      setTreasuryBalance(balance / 1e9);
      return balance;
    } catch (err) {
      console.error("Error getting treasury balance:", err);
      return 0;
    }
  };

  const checkSaleExists = async (mintAddress) => {
    if (!program) return;

    try {
      const tokenMintPubkey = new PublicKey(mintAddress);

      const [salePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("sale"), tokenMintPubkey.toBuffer()],
        programID
      );

      const saleAccount = await program.account.sale.fetch(salePda);
      
      setSaleInfo({
        owner: saleAccount.owner.toString(),
        tokenmint: saleAccount.tokenmint.toString(),
        price: saleAccount.price.toString(),
      });
      
      setOwnerWallet(saleAccount.owner.toString());
      setPrice(saleAccount.price.toString());
      
      await getTreasuryBalance(mintAddress);
      
      return true;
    } catch (err) {
      console.log("No existing sale found for this token");
      setSaleInfo(null);
      setOwnerWallet(null);
      setTreasuryBalance(0);
      return false;
    }
  };

  const loadTokenMint = async () => {
    if (!tokenMintInput) {
      setStatus("Please enter a token mint address");
      return;
    }

    setLoading(true);
    setTokenMint(tokenMintInput);
    const exists = await checkSaleExists(tokenMintInput);
    
    if (exists) {
      setStatus("ICO found! You can buy tokens.");
    } else {
      setStatus("No ICO exists for this token.");
      setTokenMint("");
    }
    setLoading(false);
  };

  const createTokenAndInitializeICO = async () => {
    if (!program) {
      setStatus("Program not loaded yet!");
      return;
    }

    setLoading(true);
    try {
      const connection = new Connection(network, opts.preflightCommitment);
      const provider = new AnchorProvider(connection, window.solana, opts);

      setStatus("Step 1/2: Creating token mint...");

      const mintKeypair = Keypair.generate();
      const mint = mintKeypair.publicKey;

      const [salePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("sale"), mint.toBuffer()],
        programID
      );

      const [treasuryPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("treasury"), mint.toBuffer()],
        programID
      );

      const lamports = await getMinimumBalanceForRentExemptMint(connection);

      const transaction = new Transaction().add(
        SystemProgram.createAccount({
          fromPubkey: provider.wallet.publicKey,
          newAccountPubkey: mint,
          space: MINT_SIZE,
          lamports,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeMintInstruction(
          mint,
          9,
          salePda,
          null,
          TOKEN_PROGRAM_ID
        )
      );

      const { blockhash } = await connection.getLatestBlockhash();
      transaction.recentBlockhash = blockhash;
      transaction.feePayer = provider.wallet.publicKey;

      transaction.partialSign(mintKeypair);
      const signedTx = await window.solana.signTransaction(transaction);
      
      const txid = await connection.sendRawTransaction(signedTx.serialize());
      await connection.confirmTransaction(txid, 'confirmed');

      setTokenMint(mint.toString());
      setTokenMintInput(mint.toString());
      setStatus(`Token created! Mint: ${mint.toString()}`);

      setStatus("Step 2/2: Initializing ICO...");

      const initTx = await program.methods
        .initializeIco(new BN(price))
        .accounts({
          sale: salePda,
          tokenmint: mint,
          treasury: treasuryPda,
          signer: provider.wallet.publicKey,
          systemProgram: web3.SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc();

      setStatus(`ICO initialized! Share mint: ${mint.toString()}`);
      setOwnerWallet(provider.wallet.publicKey.toString());
      await checkSaleExists(mint.toString());

    } catch (err) {
      console.error("Setup error:", err);
      setStatus(`Error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleBuy = async () => {
    if (!program) {
      setStatus("Program not loaded yet!");
      return;
    }
    if (!buyAmount || buyAmount <= 0) {
      setStatus("Enter a valid amount!");
      return;
    }
    if (!tokenMint) {
      setStatus("No token mint available.");
      return;
    }

    setLoading(true);
    try {
      const connection = new Connection(network, opts.preflightCommitment);
      const provider = new AnchorProvider(connection, window.solana, opts);

      const tokenMintPubkey = new PublicKey(tokenMint);

      const [salePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("sale"), tokenMintPubkey.toBuffer()],
        programID
      );

      const [treasuryPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("treasury"), tokenMintPubkey.toBuffer()],
        programID
      );

      const buyerTokenAccount = await getAssociatedTokenAddress(
        tokenMintPubkey,
        provider.wallet.publicKey
      );

      setStatus("Processing purchase...");

      const tx = await program.methods
        .buytoken(new BN(buyAmount))
        .accounts({
          sale: salePda,
          tokenmint: tokenMintPubkey,
          treasury: treasuryPda,
          buyerTokenAccount: buyerTokenAccount,
          signer: provider.wallet.publicKey,
          systemProgram: web3.SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
        })
        .rpc();

      const cost = (parseInt(buyAmount) * parseInt(price)) / 1e9;
      setStatus(`Purchased ${buyAmount} tokens for ${cost.toFixed(4)} SOL`);
      setBuyAmount("");
      
      await getTreasuryBalance(tokenMint);
    } catch (err) {
      console.error("Buy token error:", err);
      setStatus(`Error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleWithdraw = async () => {
    if (!program) {
      setStatus("Program not loaded yet!");
      return;
    }
    if (!withdrawAmount || withdrawAmount <= 0) {
      setStatus("Enter a valid withdrawal amount!");
      return;
    }
    if (!tokenMint) {
      setStatus("No token mint available.");
      return;
    }
    if (!isOwner) {
      setStatus("Only the owner can withdraw!");
      return;
    }

    setLoading(true);
    try {
      const connection = new Connection(network, opts.preflightCommitment);
      const provider = new AnchorProvider(connection, window.solana, opts);

      const tokenMintPubkey = new PublicKey(tokenMint);

      const [salePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("sale"), tokenMintPubkey.toBuffer()],
        programID
      );

      const [treasuryPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("treasury"), tokenMintPubkey.toBuffer()],
        programID
      );

      setStatus("Processing withdrawal...");

      const withdrawAmountLamports = new BN(parseFloat(withdrawAmount) * 1e9);

      const tx = await program.methods
        .withdraw(withdrawAmountLamports)
        .accounts({
          tokenmint: tokenMintPubkey,
          sale: salePda,
          treasury: treasuryPda,
          receiver: provider.wallet.publicKey,
          systemProgram: web3.SystemProgram.programId,
        })
        .rpc();

      setStatus(`Withdrawn ${withdrawAmount} SOL`);
      setWithdrawAmount("");
      
      await getTreasuryBalance(tokenMint);
    } catch (err) {
      console.error("Withdraw error:", err);
      setStatus(`Error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const autoConnect = async () => {
      if (window.solana && window.solana.isPhantom) {
        try {
          const response = await window.solana.connect({ onlyIfTrusted: true });
          setWalletAddress(response.publicKey.toString());
          await loadProgram();
        } catch (err) {
          console.log("Auto-connect failed");
        }
      }
    };
    autoConnect();
  }, []);

  const isOwner = walletAddress && ownerWallet && walletAddress === ownerWallet;

  return (
    <div className="w-screen h-screen bg-gradient-to-br from-indigo-950 via-purple-950 to-pink-950 overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -right-40 w-80 h-80 bg-purple-500 rounded-full mix-blend-multiply filter blur-3xl opacity-20 animate-blob"></div>
        <div className="absolute -bottom-40 -left-40 w-80 h-80 bg-pink-500 rounded-full mix-blend-multiply filter blur-3xl opacity-20 animate-blob" style={{animationDelay: "2s"}}></div>
        <div className="absolute top-40 left-40 w-80 h-80 bg-indigo-500 rounded-full mix-blend-multiply filter blur-3xl opacity-20 animate-blob" style={{animationDelay: "4s"}}></div>
      </div>

      <div className="relative z-10 w-full h-full flex flex-col items-center justify-start md:justify-center p-4 overflow-y-auto pt-8 md:pt-0">
        <div className="text-center mb-6 md:mb-8">
          <h1 className="text-5xl md:text-7xl font-extrabold mb-3 bg-gradient-to-r from-cyan-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
            Solana ICO
          </h1>
          <p className="text-gray-300 text-base md:text-xl font-light">
            Launch your token sale in seconds
          </p>
        </div>

        <div className="w-full max-w-4xl">
          <div className="backdrop-blur-xl bg-white/10 rounded-3xl shadow-2xl border border-white/20 p-6 md:p-8 max-h-[calc(100vh-200px)] overflow-y-auto">
            
            {!walletAddress ? (
              <div className="text-center space-y-6">
                <div className="w-24 h-24 md:w-32 md:h-32 mx-auto bg-gradient-to-br from-purple-500 to-pink-500 rounded-full flex items-center justify-center">
                  <svg className="w-12 h-12 md:w-16 md:h-16 text-white" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M10 2a8 8 0 100 16 8 8 0 000-16zM9 9a1 1 0 112 0v4a1 1 0 11-2 0V9zm1-5a1 1 0 100 2 1 1 0 000-2z"/>
                  </svg>
                </div>
                <h2 className="text-xl md:text-3xl font-bold text-white">Connect Your Wallet</h2>
                <p className="text-gray-300 text-sm md:text-lg">Get started by connecting your Phantom wallet</p>
                <button
                  onClick={connectWallet}
                  className="w-full px-6 md:px-8 py-3 md:py-4 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 rounded-xl font-bold text-white text-base md:text-lg shadow-lg transform hover:scale-105 transition-all"
                >
                  Connect Phantom Wallet
                </button>
              </div>
            ) : (
              <div className="space-y-5 md:space-y-6">
                <div className="bg-gradient-to-r from-purple-600/20 to-pink-600/20 backdrop-blur-sm rounded-2xl p-5 md:p-6 border border-purple-500/30">
                  <div className="flex flex-col md:flex-row justify-between items-start gap-4">
                    <div className="flex-1 w-full">
                      <div className="flex items-center space-x-2 mb-2">
                        <div className="w-2 h-2 md:w-3 md:h-3 bg-green-400 rounded-full"></div>
                        <p className="text-xs text-gray-400 uppercase tracking-wider">Connected</p>
                      </div>
                      <p className="text-xs md:text-sm text-white font-mono break-all bg-black/20 p-2 rounded">
                        {walletAddress}
                      </p>
                      {isOwner && (
                        <div className="mt-2 inline-block px-3 py-1 rounded-full bg-yellow-500/20 border border-yellow-500/50">
                          <span className="text-yellow-400 text-xs font-semibold">Owner</span>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={disconnectWallet}
                      className="w-full md:w-auto px-4 py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 rounded-lg text-red-400 text-xs md:text-sm font-semibold transition-all"
                    >
                      Disconnect
                    </button>
                  </div>
                </div>

                <div className="bg-gradient-to-br from-gray-800/40 to-gray-900/40 backdrop-blur-sm rounded-2xl p-5 md:p-6 border border-gray-700/50">
                  <h3 className="text-base md:text-lg font-bold text-white mb-4">Load Existing ICO</h3>
                  <input
                    type="text"
                    placeholder="Enter token mint address..."
                    value={tokenMintInput}
                    onChange={(e) => setTokenMintInput(e.target.value)}
                    className="w-full px-3 md:px-4 py-2 md:py-3 bg-black/30 border border-gray-600/50 rounded-xl text-white placeholder-gray-500 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/50 transition-all mb-3 text-xs md:text-sm"
                  />
                  <button
                    onClick={loadTokenMint}
                    disabled={loading || !tokenMintInput}
                    className="w-full px-4 md:px-6 py-2 md:py-3 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 rounded-xl font-semibold text-white text-sm md:text-base shadow-lg transform hover:scale-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? "Loading..." : "Load ICO"}
                  </button>
                </div>

                {tokenMint && saleInfo && (
                  <>
                    <div className="bg-gradient-to-br from-green-900/40 to-emerald-900/40 backdrop-blur-sm rounded-2xl p-5 md:p-6 border border-green-500/30">
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="text-base md:text-lg font-bold text-white">Token Information</h3>
                        <button
                          onClick={() => {
                            setTokenMint("");
                            setTokenMintInput("");
                            setSaleInfo(null);
                            setOwnerWallet(null);
                          }}
                          className="text-gray-400 hover:text-white transition-colors"
                        >
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                      <div className="space-y-3">
                        <div className="bg-black/20 rounded-lg p-3">
                          <p className="text-xs text-gray-400 mb-1">Mint Address</p>
                          <p className="text-xs text-green-400 font-mono break-all">{tokenMint}</p>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="bg-black/20 rounded-lg p-3">
                            <p className="text-xs text-gray-400 mb-1">Price</p>
                            <p className="text-base md:text-lg font-bold text-white">{(parseInt(saleInfo.price) / 1e9).toFixed(4)} SOL</p>
                          </div>
                          <div className="bg-black/20 rounded-lg p-3">
                            <p className="text-xs text-gray-400 mb-1">Treasury</p>
                            <p className="text-base md:text-lg font-bold text-white">{treasuryBalance.toFixed(4)} SOL</p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="bg-gradient-to-br from-purple-900/40 to-pink-900/40 backdrop-blur-sm rounded-2xl p-5 md:p-6 border border-purple-500/30">
                      <h3 className="text-base md:text-lg font-bold text-white mb-4">Buy Tokens</h3>
                      <div className="space-y-4">
                        <div>
                          <label className="block text-xs md:text-sm text-gray-300 mb-2 font-medium">Amount</label>
                          <input
                            type="number"
                            placeholder="Enter amount..."
                            value={buyAmount}
                            onChange={(e) => setBuyAmount(e.target.value)}
                            className="w-full px-3 md:px-4 py-2 md:py-3 bg-black/30 border border-gray-600/50 rounded-xl text-white placeholder-gray-500 text-xs md:text-sm"
                          />
                          {buyAmount && (
                            <div className="mt-3 bg-gradient-to-r from-purple-500/20 to-pink-500/20 rounded-lg p-3 border border-purple-500/30">
                              <div className="flex justify-between items-center">
                                <span className="text-gray-300 text-xs md:text-sm">Total:</span>
                                <span className="text-white font-bold text-sm md:text-lg">
                                  {((parseInt(buyAmount || 0) * parseInt(price)) / 1e9).toFixed(4)} SOL
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                        <button
                          onClick={handleBuy}
                          disabled={loading}
                          className="w-full px-4 md:px-6 py-3 md:py-4 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 rounded-xl font-bold text-white text-sm md:text-lg shadow-lg transform hover:scale-105 transition-all disabled:opacity-50"
                        >
                          {loading ? "Processing..." : "Buy Tokens"}
                        </button>
                      </div>
                    </div>

                    {isOwner && (
                      <div className="bg-gradient-to-br from-green-900/40 to-emerald-900/40 backdrop-blur-sm rounded-2xl p-5 md:p-6 border border-green-500/30">
                        <h3 className="text-base md:text-lg font-bold text-white mb-4">Withdraw Funds (Owner)</h3>
                        <div className="space-y-4">
                          <div className="bg-black/20 rounded-lg p-3 border border-green-500/30">
                            <div className="flex justify-between items-center">
                              <span className="text-gray-300 text-xs md:text-sm">Available:</span>
                              <span className="text-green-400 font-bold text-sm md:text-lg">
                                {treasuryBalance.toFixed(4)} SOL
                              </span>
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs md:text-sm text-gray-300 mb-2 font-medium">
                              Amount (SOL)
                            </label>
                            <input
                              type="number"
                              placeholder="Enter amount in SOL..."
                              value={withdrawAmount}
                              onChange={(e) => setWithdrawAmount(e.target.value)}
                              className="w-full px-3 md:px-4 py-2 md:py-3 bg-black/30 border border-gray-600/50 rounded-xl text-white placeholder-gray-500 text-xs md:text-sm"
                            />
                          </div>
                          <button
                            onClick={handleWithdraw}
                            disabled={loading}
                            className="w-full px-4 md:px-6 py-3 md:py-4 bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 rounded-xl font-bold text-white text-sm md:text-lg shadow-lg transform hover:scale-105 transition-all disabled:opacity-50"
                          >
                            {loading ? "Withdrawing..." : "Withdraw SOL"}
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {!tokenMint && (
                  <div className="bg-gradient-to-br from-blue-900/40 to-indigo-900/40 backdrop-blur-sm rounded-2xl p-5 md:p-6 border border-blue-500/30">
                    <h3 className="text-base md:text-lg font-bold text-white mb-4">Create New ICO</h3>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-xs md:text-sm text-gray-300 mb-2 font-medium">
                          Price per Token (lamports)
                        </label>
                        <input
                          type="number"
                          placeholder="10000000"
                          value={price}
                          onChange={(e) => setPrice(e.target.value)}
                          className="w-full px-3 md:px-4 py-2 md:py-3 bg-black/30 border border-gray-600/50 rounded-xl text-white placeholder-gray-500 text-xs md:text-sm"
                        />
                        <p className="mt-2 text-xs text-gray-400 bg-black/20 rounded-lg p-2">
                          = {(parseInt(price || 0) / 1e9).toFixed(4)} SOL per token
                        </p>
                      </div>
                      <button
                        onClick={createTokenAndInitializeICO}
                        disabled={loading}
                        className="w-full px-4 md:px-6 py-3 md:py-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 rounded-xl font-bold text-white text-sm md:text-lg shadow-lg transform hover:scale-105 transition-all disabled:opacity-50"
                      >
                        {loading ? "Creating..." : "Launch ICO"}
                      </button>
                    </div>
                  </div>
                )}

                {status && (
                  <div className={`backdrop-blur-sm rounded-2xl p-4 border text-sm md:text-base ${
                    status.includes('Error') || status.includes('error')
                      ? 'bg-red-900/40 border-red-500/30 text-red-200'
                      : 'bg-green-900/40 border-green-500/30 text-green-200'
                  }`}>
                    <p className="break-words">{status}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 text-center">
          <p className="text-gray-400 text-xs md:text-sm">
            Powered by Dani developer's
          </p>
        </div>
      </div>

      <style jsx>{`
        @keyframes blob {
          0%, 100% {
            transform: translate(0, 0) scale(1);
          }
          25% {
            transform: translate(20px, -50px) scale(1.1);
          }
          50% {
            transform: translate(-20px, 20px) scale(0.9);
          }
          75% {
            transform: translate(50px, 50px) scale(1.05);
          }
        }

        .animate-blob {
          animation: blob 7s infinite;
        }
      `}</style>
    </div>
  );
}
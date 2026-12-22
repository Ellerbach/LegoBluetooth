    let session = null, queryQueue = [], queryPending = false;
    function resetQueryEpoch(epoch) { session = null; queryQueue = []; queryPorts.clear(); }
    const queryPorts = new Map(), readingElements = new Map();
    function enqueue(bytes, port, revision) { queryQueue.push({body:bytes.map(n => n.toString(16).padStart(2, "0")).join(" "), port, revision}); }
    function planQueries(rows, current) {
      const next = connected ? current[3] || "connected" : null;
      if (next !== session) {
        session = next; queryQueue = []; queryPorts.clear();
        if (connected) {
          for (const id of [11,6,7,3,4,5,8,24,25]) enqueue([5,0,1,id,5]);
          enqueue([5,0,1,6,2]);
        }
      }
      if (!connected) return;
      const ports = rows.filter(row => row[0] === "port");
      for (const [port, entry] of queryPorts) {
        if (!ports.some(row => Number(row[1]) === port && (row[4] || row[2]) === entry.revision)) queryPorts.delete(port);
      }
      for (const row of ports) {
        const port = Number(row[1]), type = Number(row[2]), revision = row[4] || row[2];
        if (![20,21,23,43].includes(type)) continue;
        let entry = queryPorts.get(port);
        if (!entry || entry.revision !== revision) {
          entry = {revision, configured:false}; queryPorts.set(port, entry);
          enqueue([5,0,0x21,port,1], port, revision);
        }
        const reading = rows.find(r => r[0] === "reading" && Number(r[1]) === port);
        const info = reading && packet(reading[2], 67);
        if (!entry.configured && info && info.length >= 8 && info[1] === 1) {
          entry.configured = true;
          if (info[4] & 1) {
            for (const part of [1,3,4,128]) enqueue([6,0,0x22,port,0,part], port, revision);
            enqueue([10,0,0x41,port,0,type === 43 || type === 23 ? 1 : 50,0,0,0,1], port, revision);
            enqueue([5,0,0x21,port,0], port, revision);
          }
        }
      }
    }
    setInterval(async () => {
      if (!connected || actionPending || queryPending || !queryQueue.length || [...motors.values()].some(m => m.speed !== 0 || m.pending)) return;
      const item = queryQueue.shift(), started = session;
      if (item.port !== undefined && (!queryPorts.has(item.port) || queryPorts.get(item.port).revision !== item.revision)) return;
      queryPending = true;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const response = await fetch("/query", {method:"POST", headers:{"X-Lego-Remote":"1","X-Lego-Hub":String(started),"Content-Type":"text/plain"}, body:item.body, signal:controller.signal});
        if (response.status === 409 && session === started) queryQueue.unshift(item);
        else if (!response.ok) throw new Error(await response.text());
      } catch (e) {
        if (controller.signal.aborted) error(new Error("Automatic query timed out."));
        else error(e);
        if (session === started) {
          if (item.port !== undefined) {
            const entry = queryPorts.get(item.port);
            if (entry) entry.configured = false;
          }
          item.retries = (item.retries || 0) + 1;
          if (item.retries < 3) queryQueue.push(item);
        }
      } finally { clearTimeout(timeout); queryPending = false; }
    }, 500);

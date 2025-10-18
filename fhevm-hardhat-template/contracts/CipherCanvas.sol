// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint32, euint64, externalEuint32} from "@fhevm/solidity/lib/FHE.sol";
import {SepoliaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title CipherCanvas - FHE-enabled on-chain canvas NFT with encrypted emotes
contract CipherCanvas is ERC721, SepoliaConfig {
    enum EmoteKind { Applause, Flame, Thumb, Confetti }

    struct CanvasMeta {
        string uri;          // IPFS metadata uri (ipfs://...)
        address author;      // creator address
        // encrypted emote counters
        euint32 applause;
        euint32 flame;
        euint32 thumb;
        euint32 confetti;
    }

    struct Note {
        address author;
        string uri;      // IPFS uri or data: URI
        bool encrypted;  // true if content is encrypted off-chain
        uint256 timestamp;
    }

    uint256 private _nextTokenId;
    mapping(uint256 => CanvasMeta) private _canvas;
    mapping(uint256 => mapping(address => bool)) private _applauded; // single Applause per address
    mapping(uint256 => Note[]) private _notes;

    event CanvasMinted(uint256 indexed tokenId, address indexed author, string uri);
    event Emoted(uint256 indexed tokenId, address indexed user, EmoteKind kind);
    event NoteAppended(uint256 indexed tokenId, address indexed author, string uri, bool encrypted);
    event PatronageSent(uint256 indexed tokenId, address indexed from, uint256 amount);

    constructor() ERC721("CipherCanvas", "CIPHER") {}

    function forgeCanvasNFT(string calldata uri, string calldata /*title*/ ) external returns (uint256) {
        uint256 tokenId = ++_nextTokenId;
        _safeMint(msg.sender, tokenId);

        euint32 zero = FHE.asEuint32(0);

        _canvas[tokenId] = CanvasMeta({
            uri: uri,
            author: msg.sender,
            applause: zero,
            flame: zero,
            thumb: zero,
            confetti: zero
        });

        _allowAll(_canvas[tokenId]);

        emit CanvasMinted(tokenId, msg.sender, uri);
        return tokenId;
    }

    function _allowAll(CanvasMeta storage m) internal {
        FHE.allowThis(m.applause); FHE.allow(m.applause, msg.sender);
        FHE.allowThis(m.flame);    FHE.allow(m.flame, msg.sender);
        FHE.allowThis(m.thumb);    FHE.allow(m.thumb, msg.sender);
        FHE.allowThis(m.confetti); FHE.allow(m.confetti, msg.sender);
    }

    /// @notice Legacy single-emote kept for compatibility (Applause)
    function applaudCanvas(externalEuint32 encryptedOne, bytes calldata inputProof, uint256 tokenId) external {
        emote(encryptedOne, inputProof, tokenId, uint8(EmoteKind.Applause));
    }

    /// @notice Add an encrypted +1 to an emote kind
    function emote(
        externalEuint32 encryptedOne,
        bytes calldata inputProof,
        uint256 tokenId,
        uint8 kind
    ) public {
        require(_exists(tokenId), "Invalid tokenId");
        EmoteKind k = EmoteKind(kind);

        // For Applause, restrict to one per address
        if (k == EmoteKind.Applause) {
            require(!_applauded[tokenId][msg.sender], "Already applauded");
            _applauded[tokenId][msg.sender] = true;
        }

        euint32 one = FHE.fromExternal(encryptedOne, inputProof);
        CanvasMeta storage m = _canvas[tokenId];

        if (k == EmoteKind.Applause)      { m.applause = FHE.add(m.applause, one); }
        else if (k == EmoteKind.Flame)    { m.flame    = FHE.add(m.flame, one); }
        else if (k == EmoteKind.Thumb)    { m.thumb    = FHE.add(m.thumb, one); }
        else if (k == EmoteKind.Confetti) { m.confetti = FHE.add(m.confetti, one); }
        else { revert("Invalid emote kind"); }

        _allowAll(m);
        emit Emoted(tokenId, msg.sender, k);
    }

    /// @notice Return encrypted emote handles in order [applause, flame, thumb, confetti]
    function pullEncryptedEmotes(uint256 tokenId) external view returns (euint32[4] memory out) {
        require(_exists(tokenId), "Invalid tokenId");
        CanvasMeta storage m = _canvas[tokenId];
        out[0] = m.applause; out[1] = m.flame; out[2] = m.thumb; out[3] = m.confetti;
    }

    /// @notice Append a note (content stored on IPFS or data: URI)
    function appendNote(uint256 tokenId, string calldata uri, bool encrypted) external {
        require(_exists(tokenId), "Invalid tokenId");
        _notes[tokenId].push(Note({
            author: msg.sender,
            uri: uri,
            encrypted: encrypted,
            timestamp: block.timestamp
        }));
        emit NoteAppended(tokenId, msg.sender, uri, encrypted);
    }

    function notesCount(uint256 tokenId) external view returns (uint256) {
        require(_exists(tokenId), "Invalid tokenId");
        return _notes[tokenId].length;
    }

    function noteAt(uint256 tokenId, uint256 index) external view returns (address, string memory, bool, uint256) {
        require(_exists(tokenId), "Invalid tokenId");
        require(index < _notes[tokenId].length, "Index out of bounds");
        Note storage n = _notes[tokenId][index];
        return (n.author, n.uri, n.encrypted, n.timestamp);
    }

    /// @notice Send a tip to the owner of a token
    function patron(uint256 tokenId) external payable {
        require(_exists(tokenId), "Invalid tokenId");
        require(msg.value > 0, "No value");
        address payable receiver = payable(ownerOf(tokenId));
        (bool ok, ) = receiver.call{ value: msg.value }("");
        require(ok, "Transfer failed");
        emit PatronageSent(tokenId, msg.sender, msg.value);
    }

    /// @notice Return encrypted Applause counter for legacy UI
    function getEncryptedApplause(uint256 tokenId) external view returns (euint32) {
        require(_exists(tokenId), "Invalid tokenId");
        return _canvas[tokenId].applause;
    }

    /// @notice Return public metadata (uri, owner, author)
    function canvasInfo(uint256 tokenId) external view returns (string memory, address, address) {
        require(_exists(tokenId), "Invalid tokenId");
        return (_canvas[tokenId].uri, ownerOf(tokenId), _canvas[tokenId].author);
    }

    /// @notice Return all canvas info with encrypted Applause handles for UI sync
    function listAllCanvas()
        external
        view
        returns (
            string[] memory uris,
            address[] memory authors,
            address[] memory owners,
            euint32[] memory applause
        )
    {
        uint256 n = _nextTokenId;
        uris = new string[](n);
        authors = new address[](n);
        owners = new address[](n);
        applause = new euint32[](n);
        for (uint256 i = 0; i < n; i++) {
            uint256 tokenId = i + 1;
            if (_ownerOf(tokenId) == address(0)) {
                continue;
            }
            CanvasMeta storage m = _canvas[tokenId];
            uris[i] = m.uri;
            authors[i] = m.author;
            owners[i] = ownerOf(tokenId);
            applause[i] = m.applause;
        }
    }

    /// @notice Total minted supply
    function totalMinted() external view returns (uint256) {
        return _nextTokenId;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        require(_exists(tokenId), "Invalid tokenId");
        return _canvas[tokenId].uri;
    }

    function _exists(uint256 tokenId) internal view returns (bool) {
        return tokenId > 0 && tokenId <= _nextTokenId && _ownerOf(tokenId) != address(0);
    }
}




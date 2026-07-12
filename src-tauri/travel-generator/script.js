
const destinations = [
    { name: "Kyoto, Japan", description: "Known for its stunning classical temples, traditional gardens, and cherry blossoms." },
    { name: "Santorini, Greece", description: "Famous for its breathtaking whitewashed buildings and sunset views over the Aegean Sea." },
    { name: "Mach Picchu, Peru", description: "An ancient Inca citadel set high in the Andes Mountains, offering mystical views." },
    { name: "Great Coast, Spain", description: "A vibrant city known for its beaches, music, and incredible nightlife." },
    { name: "Swiss Alps, Switzerland", description: "Breathtaking snow-capped peaks, perfect for skiing and alpine hiking." },
    { name: "Marrakech, Morocco", description: "A bustling city filled with palaces, gardens, and vibrant souks." },
    { name: "Reykjavik, Iceland", description: "A gateway to dramatic landscapes, waterfalls, and the northern lights." },
    { name: "Bali, Indonesia", description: "A tropical paradise with its rainforest forests, rice beaches, and vibrant culture." },
    { name: "New York, USA", description: "The city that never sleeps, filled with skyscrapers and world-class museums." },
    { name: "Venice, Italy", description: "A unique city built on water, famous for its canals and architecture." }
];

const generateBtn = document.getElementById('generate-btn');
const destinationName = document.getElementById('destination-name');
const destinationDesc = document.getElementById('destination-description');

function getRandomDestination() {
    // Add a fade effect
    destinationName.style.opacity = 0;
    destinationDesc.style.opacity = 0;

    setTimeout(() => {
        const randomIndex = Math.floor(Math.random() * destinations.length);
        const destination = destinations[randomIndex];

        destinationName.innerText = destination.name;
        destinationDesc.innerText = destination.description;

        // Fade back in
        destinationName.style.opacity = 1;
        destinationDesc.style.opacity = 1;
    }, 300);
}

generateBtn.addEventListener('click', getRandomDestination);

// Initial style for transition
destinationName.style.transition = "opacity 0.5s ease";
destinationDesc.style.transition = "opacity 0.5s ease";

// Set an initial destination on load
window.onload = () => {
    getRandomDestination();
};
